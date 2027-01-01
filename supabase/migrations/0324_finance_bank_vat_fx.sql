-- 0324_finance_bank_vat_fx.sql -- Finance F6: bank statements and reconciliation, VAT returns, exchange rates, reminders
-- (design 10, 11, 12, 8.4). Run after 0323. Safe to run more than once.
-- Bank data is read and written only by the service role after the app's own tenant and access checks: the bank tables have
-- RLS and no policy. Exchange rates are reference data: members may read them. Matching changes nothing in the ledger.

alter table fin_bank_accounts add column if not exists import_map jsonb;

-- ---------------------------------------------------------------- bank statements (design 10)
create table if not exists fin_bank_statements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  bank_account_id uuid not null,
  file_name text check (char_length(file_name) <= 200),
  from_date date,
  to_date date,
  opening_balance numeric(18,3),
  closing_balance numeric(18,3),
  lines_added int not null default 0,
  lines_skipped int not null default 0,
  imported_by uuid,
  unique (tenant_id, id),
  foreign key (tenant_id, bank_account_id) references fin_bank_accounts (tenant_id, id) on delete cascade
);
create index if not exists fin_bank_statements_account on fin_bank_statements (tenant_id, bank_account_id, created_at desc);
alter table fin_bank_statements enable row level security;

create table if not exists fin_bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  statement_id uuid not null,
  bank_account_id uuid not null,
  line_date date not null,
  description text check (char_length(description) <= 500),
  reference text check (char_length(reference) <= 120),
  amount numeric(18,3) not null check (amount <> 0),
  balance numeric(18,3),
  -- Same bank account, date, amount, description and running balance: a line imported twice is skipped (design 10).
  fingerprint text not null,
  status text not null default 'open' check (status in ('open','matched','ignored')),
  unique (tenant_id, id),
  unique (tenant_id, bank_account_id, fingerprint),
  foreign key (tenant_id, statement_id) references fin_bank_statements (tenant_id, id) on delete cascade,
  foreign key (tenant_id, bank_account_id) references fin_bank_accounts (tenant_id, id) on delete cascade
);
create index if not exists fin_bank_lines_open on fin_bank_statement_lines (tenant_id, bank_account_id, status, line_date);
alter table fin_bank_statement_lines enable row level security;

create table if not exists fin_bank_matches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  statement_line_id uuid not null,
  entry_line_id uuid not null,
  matched_by uuid,
  matched_at timestamptz not null default now(),
  unique (entry_line_id),
  foreign key (tenant_id, statement_line_id) references fin_bank_statement_lines (tenant_id, id) on delete cascade
);
create index if not exists fin_bank_matches_line on fin_bank_matches (tenant_id, statement_line_id);
alter table fin_bank_matches enable row level security;

-- One statement line to one or more book lines of the bank account's ledger account; their sum must equal the line.
create or replace function fin_bank_match(p_tenant uuid, p_line_id uuid, p_entry_line_ids uuid[], p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_line fin_bank_statement_lines; v_acc uuid; v_sum numeric; v_n int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':finbank', 0));
  select * into v_line from fin_bank_statement_lines where tenant_id = p_tenant and id = p_line_id for update;
  if not found then perform fin_raise('FN006', 'statement line not found'); end if;
  if v_line.status <> 'open' then perform fin_raise('FN006', 'the statement line is ' || v_line.status); end if;
  select account_id into v_acc from fin_bank_accounts where tenant_id = p_tenant and id = v_line.bank_account_id;
  if p_entry_line_ids is null or cardinality(p_entry_line_ids) = 0 then perform fin_raise('FN001', 'choose a book line'); end if;
  select count(*), coalesce(sum(l.debit - l.credit), 0) into v_n, v_sum
    from fin_entry_lines l where l.tenant_id = p_tenant and l.id = any(p_entry_line_ids) and l.account_id = v_acc;
  if v_n <> cardinality(p_entry_line_ids) then perform fin_raise('FN006', 'a book line is not on this bank account'); end if;
  if exists (select 1 from fin_bank_matches where entry_line_id = any(p_entry_line_ids)) then
    perform fin_raise('FN012', 'a book line is already matched');
  end if;
  if round(v_sum, 3) <> round(v_line.amount, 3) then perform fin_raise('FN009', 'the book lines do not add up to the statement line'); end if;
  insert into fin_bank_matches (tenant_id, statement_line_id, entry_line_id, matched_by)
    select p_tenant, p_line_id, x, p_user from unnest(p_entry_line_ids) x;
  update fin_bank_statement_lines set status = 'matched' where tenant_id = p_tenant and id = p_line_id;
  return v_n;
end $$;
revoke all on function fin_bank_match(uuid, uuid, uuid[], uuid) from public, anon, authenticated;
grant execute on function fin_bank_match(uuid, uuid, uuid[], uuid) to service_role;

-- Undo a match, or set a line aside (ignore) and back (restore).
create or replace function fin_bank_set(p_tenant uuid, p_line_id uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare v_line fin_bank_statement_lines;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':finbank', 0));
  select * into v_line from fin_bank_statement_lines where tenant_id = p_tenant and id = p_line_id for update;
  if not found then perform fin_raise('FN006', 'statement line not found'); end if;
  if p_action = 'unmatch' and v_line.status = 'matched' then
    delete from fin_bank_matches where tenant_id = p_tenant and statement_line_id = p_line_id;
    update fin_bank_statement_lines set status = 'open' where tenant_id = p_tenant and id = p_line_id;
  elsif p_action = 'ignore' and v_line.status = 'open' then
    update fin_bank_statement_lines set status = 'ignored' where tenant_id = p_tenant and id = p_line_id;
  elsif p_action = 'restore' and v_line.status = 'ignored' then
    update fin_bank_statement_lines set status = 'open' where tenant_id = p_tenant and id = p_line_id;
  else
    perform fin_raise('FN006', 'the statement line is ' || v_line.status);
  end if;
end $$;
revoke all on function fin_bank_set(uuid, uuid, text) from public, anon, authenticated;
grant execute on function fin_bank_set(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------- exchange rates (design 12)
create table if not exists fin_exchange_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  rate_date date not null,
  rate numeric(18,8) not null check (rate > 0),
  created_by uuid,
  unique (tenant_id, currency, rate_date)
);
alter table fin_exchange_rates enable row level security;
drop policy if exists "fin_exchange_rates: tenant read" on fin_exchange_rates;
create policy "fin_exchange_rates: tenant read" on fin_exchange_rates for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- ---------------------------------------------------------------- VAT returns (design 11)
-- The box layouts live in the app (src/lib/finance/vat/layouts.ts) and are to be checked against the current ZATCA/FTA forms
-- before release; this table keeps what was filed.
create table if not exists fin_vat_returns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  from_date date not null,
  to_date date not null,
  scheme text not null,
  figures jsonb not null,
  filed_by uuid,
  filed_at timestamptz not null default now(),
  entry_id uuid,
  check (to_date >= from_date),
  unique (tenant_id, id),
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id)
);
create index if not exists fin_vat_returns_dates on fin_vat_returns (tenant_id, from_date, to_date);
alter table fin_vat_returns enable row level security;

-- Stores a filed return; with p_lines, posts the settlement (vat.settlement) in the same transaction. Refuses an overlap.
create or replace function fin_file_vat_return(p_tenant uuid, p_from date, p_to date, p_scheme text, p_figures jsonb, p_lines jsonb, p_user uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_books fin_books; v_id uuid; v_entry uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_books from fin_books where tenant_id = p_tenant;
  if not found or v_books.status <> 'active' then perform fin_raise('FN004', 'the books are not set up or are paused'); end if;
  if v_books.owner = 'erp' then perform fin_raise('FN008', 'the ERP keeps the books for this workspace'); end if;
  if p_from is null or p_to is null or p_to < p_from then perform fin_raise('FN002', 'choose the period of the return'); end if;
  if exists (select 1 from fin_vat_returns where tenant_id = p_tenant and from_date <= p_to and to_date >= p_from) then
    perform fin_raise('FN012', 'a return is already filed for part of this period');
  end if;
  if p_lines is not null and jsonb_typeof(p_lines) = 'array' and jsonb_array_length(p_lines) > 0 then
    v_entry := fin_post(p_tenant, jsonb_build_object('entry_date', p_to, 'source_type', 'vat_return', 'event', 'vat.settlement',
                 'source_ref', 'VAT ' || p_from || ' to ' || p_to, 'description', 'VAT return ' || p_from || ' to ' || p_to,
                 'currency', v_books.base_currency, 'fx_rate', 1, 'via', 'app', 'posted_by', p_user),
               p_lines, '[]'::jsonb, '[]'::jsonb);
  end if;
  insert into fin_vat_returns (tenant_id, from_date, to_date, scheme, figures, filed_by, entry_id)
  values (p_tenant, p_from, p_to, p_scheme, coalesce(p_figures, '{}'::jsonb), p_user, v_entry)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function fin_file_vat_return(uuid, date, date, text, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function fin_file_vat_return(uuid, date, date, text, jsonb, jsonb, uuid) to service_role;

-- ---------------------------------------------------------------- reminders (design 8.4, "dunning lite")
create table if not exists fin_dunning_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  account_id uuid not null,
  level int not null check (level between 1 and 3),
  items jsonb not null default '[]'::jsonb,
  sent_to text,
  sent_by uuid,
  sent_at timestamptz not null default now()
);
create index if not exists fin_dunning_log_account on fin_dunning_log (tenant_id, account_id, level, sent_at desc);
alter table fin_dunning_log enable row level security;
