-- 0323_finance_stock_projects.sql -- Finance F5: stock to the ledger, opening stock, contract billing (design 6.2, 7.2, 8.5, F5).
-- Run after 0322. Safe to run more than once. A database without the Logistics tables (0297) applies it cleanly: the trigger on
-- stock_documents is created only when that table exists, and the stock take-on then finds no stock to bring in.
-- Nothing changes for a workspace whose books are not active and kept here (fin_books_here).

-- ---------------------------------------------------------------- stock documents -> posting queue (design 7.2)
-- The row is only a pointer: the queue reads the movements after the Logistics transaction has committed. Finance never
-- writes a Logistics table.
create or replace function stock_documents_finance_enqueue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not fin_books_here(new.tenant_id) then return new; end if;
  insert into fin_queue (tenant_id, source_type, source_id, event, actor_id)
  values (new.tenant_id, 'stock_document', new.id, 'post', coalesce(new.posted_by, auth.uid()))
  on conflict (tenant_id, source_type, source_id, event) do nothing;
  return new;
end $$;
revoke all on function stock_documents_finance_enqueue() from public, anon, authenticated;

do $$ begin
  if to_regclass('public.stock_documents') is not null then
    drop trigger if exists stock_documents_finance_enqueue on stock_documents;
    create trigger stock_documents_finance_enqueue after insert on stock_documents
      for each row execute function stock_documents_finance_enqueue();
  end if;
end $$;

-- ---------------------------------------------------------------- contract billing on invoices (design 6.2, F5)
-- Additive only: four nullable columns beside the e-invoice ones. The e-invoice layout and files do not read them.
alter table invoices add column if not exists billing_kind text;
alter table invoices add column if not exists retention_held numeric(14,2);
alter table invoices add column if not exists advance_recovered numeric(14,2);
alter table invoices add column if not exists contract_project_id uuid;
alter table invoices drop constraint if exists invoices_billing_kind_check;
alter table invoices add constraint invoices_billing_kind_check
  check (billing_kind is null or billing_kind in ('standard','advance','progress','retention_release'));
alter table invoices drop constraint if exists invoices_deductions_check;
alter table invoices add constraint invoices_deductions_check
  check (coalesce(retention_held, 0) >= 0 and coalesce(advance_recovered, 0) >= 0
         and (coalesce(retention_held, 0) + coalesce(advance_recovered, 0) = 0
              or coalesce(retention_held, 0) + coalesce(advance_recovered, 0) <= coalesce(total, 0)));
do $$ begin
  if to_regclass('public.contract_projects') is not null and not exists (select 1 from pg_constraint where conname = 'invoices_contract_project_fk') then
    alter table invoices add constraint invoices_contract_project_fk foreign key (contract_project_id) references contract_projects(id) on delete set null;
  end if;
end $$;
create index if not exists invoices_contract_project on invoices (tenant_id, contract_project_id) where contract_project_id is not null;

-- ---------------------------------------------------------------- opening stock (design 8.5)
-- Brings the inventory account to the value of stock on hand: sum of stock_valuation.value less what the ledger already
-- holds on inventory accounts. Refused while stock documents wait in the queue (their value would be counted twice) and
-- when it was done before and not reversed. The lines come from the caller (the default accounts); the value is checked here.
create or replace function fin_takeon_stock(p_tenant uuid, p_lines jsonb, p_value numeric, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_books fin_books; v_stock numeric := 0; v_ledger numeric := 0;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_books from fin_books where tenant_id = p_tenant;
  if not found or v_books.status <> 'active' then perform fin_raise('FN004', 'the books are not set up or are paused'); end if;
  if v_books.owner = 'erp' then perform fin_raise('FN008', 'the ERP keeps the books for this workspace'); end if;
  if exists (select 1 from fin_entries where tenant_id = p_tenant and source_type = 'opening' and event = 'takeon.stock' and reversed_by_id is null) then
    perform fin_raise('FN012', 'opening stock was already brought in');
  end if;
  if exists (select 1 from fin_queue where tenant_id = p_tenant and source_type = 'stock_document' and status in ('pending','failed')) then
    perform fin_raise('FN012', 'stock documents are waiting to post; post or fix them first');
  end if;
  if to_regclass('public.stock_valuation') is not null then
    execute 'select coalesce(sum(value), 0) from stock_valuation where tenant_id = $1' into v_stock using p_tenant;
  end if;
  select coalesce(sum(l.debit - l.credit), 0) into v_ledger
    from fin_entry_lines l join fin_accounts a on a.id = l.account_id and a.tenant_id = l.tenant_id
   where l.tenant_id = p_tenant and a.control = 'inventory';
  if round(v_stock - v_ledger, 2) <> round(p_value, 2) then
    perform fin_raise('FN012', 'the stock value changed; reload and try again');
  end if;
  if round(p_value, 2) = 0 then perform fin_raise('FN001', 'nothing to bring in'); end if;
  return fin_post(p_tenant, jsonb_build_object('entry_date', v_books.go_live_date - 1, 'source_type', 'opening', 'event', 'takeon.stock',
           'description', 'Stock on hand at go-live', 'currency', v_books.base_currency, 'fx_rate', 1, 'via', 'system', 'posted_by', p_user),
         p_lines, '[]'::jsonb, '[]'::jsonb);
end $$;
revoke all on function fin_takeon_stock(uuid, jsonb, numeric, uuid) from public, anon, authenticated;
grant execute on function fin_takeon_stock(uuid, jsonb, numeric, uuid) to service_role;

-- What fin_takeon_stock would bring in, for the screen (service role only).
create or replace function fin_stock_gap(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_stock numeric := 0; v_ledger numeric := 0; v_has boolean := to_regclass('public.stock_valuation') is not null;
begin
  if v_has then
    execute 'select coalesce(sum(value), 0) from stock_valuation where tenant_id = $1' into v_stock using p_tenant;
  end if;
  select coalesce(sum(l.debit - l.credit), 0) into v_ledger
    from fin_entry_lines l join fin_accounts a on a.id = l.account_id and a.tenant_id = l.tenant_id
   where l.tenant_id = p_tenant and a.control = 'inventory';
  return jsonb_build_object('logistics', v_has, 'stock', round(v_stock, 2), 'ledger', round(v_ledger, 2),
    'done', exists (select 1 from fin_entries where tenant_id = p_tenant and source_type = 'opening' and event = 'takeon.stock' and reversed_by_id is null),
    'waiting', (select count(*) from fin_queue where tenant_id = p_tenant and source_type = 'stock_document' and status in ('pending','failed')));
end $$;
revoke all on function fin_stock_gap(uuid) from public, anon, authenticated;
grant execute on function fin_stock_gap(uuid) to service_role;
