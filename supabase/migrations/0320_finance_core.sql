-- 0320_finance_core.sql -- Finance F1 (docs/design/finance.md sections 3.1, 3.2, 3.3, 4). Numbered from 0320 so that
-- Logistics L4-L6 (0302 onwards, built on another branch) cannot collide with it.
-- Books, chart of accounts, cost centres, fiscal years and periods, document types, default accounts, posting rules,
-- the append-only general ledger, open items, allocations, tax lines, the posting queue and manual journals.
--
-- Security model (design D3-D5):
--   group L (ledger and set-up): RLS on and NO policy at all -> members can neither read nor write through PostgREST.
--   group D (masters and documents): one SELECT policy each, no write policy.
--   Only the fin_* functions below write, and only the service role may execute them (revoke after every function;
--   src/lib/finance/rls.test.ts fails the build without it). fin_entries and fin_entry_lines refuse every update and
--   delete, service role included, except setting reversed_by_id inside a fin_* function.
-- Safe to run more than once. The app works without it (Finance says a database update is needed).

-- ---------------------------------------------------------------- group L: books and counters
create table if not exists fin_books (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  status text not null default 'active' check (status in ('active','paused')),
  owner text not null default 'bpmsquare' check (owner in ('bpmsquare','erp')),
  base_currency text not null,
  fy_start_month smallint not null default 1 check (fy_start_month between 1 and 12),
  go_live_date date not null,
  country text not null default 'SA' check (country in ('SA','AE','KW','QA','BH','OM','other')),
  vat_scheme text not null default 'ksa' check (vat_scheme in ('ksa','uae','bahrain','oman','generic','none')),
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table fin_books enable row level security;

create table if not exists fin_counters (
  tenant_id uuid not null references tenants(id) on delete cascade,
  series text not null,
  last_no bigint not null default 0,
  primary key (tenant_id, series)
);
alter table fin_counters enable row level security;

-- ---------------------------------------------------------------- group D: masters
create table if not exists fin_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  code text not null check (code ~ '^[0-9A-Z.\-]{1,12}$'),
  name text not null check (char_length(name) between 1 and 120),
  name_ar text,
  type text not null check (type in ('asset','liability','equity','income','expense')),
  subtype text not null check (subtype in ('current_asset','fixed_asset','current_liability','long_term_liability','equity','revenue','other_income','cost_of_sales','operating_expense','other_expense')),
  control text check (control in ('ar','ap','bank','inventory','vat')),
  parent_id uuid,
  is_heading boolean not null default false,
  active boolean not null default true,
  custom_data jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
alter table fin_accounts drop constraint if exists fin_accounts_parent_fk;
alter table fin_accounts add constraint fin_accounts_parent_fk foreign key (tenant_id, parent_id) references fin_accounts (tenant_id, id);
alter table fin_accounts enable row level security;
drop policy if exists "fin_accounts: tenant read" on fin_accounts;
create policy "fin_accounts: tenant read" on fin_accounts for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists fin_cost_centres (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  code text not null check (code ~ '^[0-9A-Z.\-_]{1,20}$'),
  name text not null check (char_length(name) between 1 and 120),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
alter table fin_cost_centres enable row level security;
drop policy if exists "fin_cost_centres: tenant read" on fin_cost_centres;
create policy "fin_cost_centres: tenant read" on fin_cost_centres for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists fin_fiscal_years (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  name text not null,
  start_date date not null,
  end_date date not null check (end_date > start_date),
  unique (tenant_id, id),
  unique (tenant_id, start_date)
);
alter table fin_fiscal_years enable row level security;
drop policy if exists "fin_fiscal_years: tenant read" on fin_fiscal_years;
create policy "fin_fiscal_years: tenant read" on fin_fiscal_years for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists fin_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  year_id uuid not null,
  period_no smallint not null check (period_no between 1 and 12),
  name text not null,
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  status text not null default 'open' check (status in ('open','closed','locked')),
  closed_by uuid,
  closed_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, start_date),
  foreign key (tenant_id, year_id) references fin_fiscal_years (tenant_id, id) on delete cascade
);
alter table fin_periods enable row level security;
drop policy if exists "fin_periods: tenant read" on fin_periods;
create policy "fin_periods: tenant read" on fin_periods for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists fin_document_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  object text not null check (object in ('journal','bill','payment')),
  kind text not null check (kind in ('general','accrual','bill','credit','receipt','payment')),
  name text not null,
  prefix text not null check (prefix ~ '^[A-Z][A-Z0-9]{1,9}$'),
  template jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  required_fields jsonb not null default '[]'::jsonb,
  is_default boolean not null default false,
  active boolean not null default true,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, object, name)
);
create unique index if not exists fin_document_types_one_default on fin_document_types (tenant_id, object, kind) where is_default;
alter table fin_document_types enable row level security;
drop policy if exists "fin_document_types: tenant read" on fin_document_types;
create policy "fin_document_types: tenant read" on fin_document_types for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- ---------------------------------------------------------------- group L: default accounts and posting rules
create table if not exists fin_account_roles (
  tenant_id uuid not null references tenants(id) on delete cascade,
  role text not null,
  account_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, role),
  foreign key (tenant_id, account_id) references fin_accounts (tenant_id, id)
);
alter table fin_account_roles enable row level security;

create table if not exists fin_posting_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  event text not null,
  amount_key text not null,
  side text not null check (side in ('debit','credit')),
  role text,
  account_id uuid,
  match jsonb not null default '{}'::jsonb,
  seq int not null default 0,
  active boolean not null default true,
  note text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (role is not null or account_id is not null),
  foreign key (tenant_id, account_id) references fin_accounts (tenant_id, id)
);
create index if not exists fin_posting_rules_event on fin_posting_rules (tenant_id, event, amount_key);
alter table fin_posting_rules enable row level security;

-- ---------------------------------------------------------------- group L: the ledger
create table if not exists fin_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  entry_date date not null,
  period_id uuid not null,
  source_type text not null check (source_type in ('journal','invoice','payment','allocation','supplier_bill','stock_document','retention','vat_return','opening')),
  source_id uuid,
  event text not null,
  source_ref text,
  description text check (char_length(description) <= 300),
  entity_id text,
  currency text not null,
  fx_rate numeric(18,8) not null default 1,
  total numeric(18,3) not null,
  date_shifted boolean not null default false,
  reverses_id uuid,
  reversed_by_id uuid,
  via text not null default 'app' check (via in ('app','api','import','assistant','integration','system')),
  posted_by uuid,
  posted_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  foreign key (tenant_id, period_id) references fin_periods (tenant_id, id)
);
alter table fin_entries drop constraint if exists fin_entries_reverses_fk;
alter table fin_entries add constraint fin_entries_reverses_fk foreign key (tenant_id, reverses_id) references fin_entries (tenant_id, id);
alter table fin_entries drop constraint if exists fin_entries_reversed_by_fk;
alter table fin_entries add constraint fin_entries_reversed_by_fk foreign key (tenant_id, reversed_by_id) references fin_entries (tenant_id, id);
create unique index if not exists fin_entries_one_reversal on fin_entries (reverses_id) where reverses_id is not null;
create unique index if not exists fin_entries_once on fin_entries (tenant_id, source_type, source_id, event) where source_id is not null and reverses_id is null;
create index if not exists fin_entries_date on fin_entries (tenant_id, entry_date desc);
create index if not exists fin_entries_source on fin_entries (tenant_id, source_type, source_id);
alter table fin_entries enable row level security;

create table if not exists fin_entry_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  entry_id uuid not null,
  line_no int not null,
  entry_date date not null,
  account_id uuid not null,
  debit numeric(18,3) not null default 0,
  credit numeric(18,3) not null default 0,
  amount_cur numeric(18,3),
  description text,
  cost_centre_id uuid,
  project_id uuid references contract_projects(id),
  party_type text check (party_type in ('account','supplier')),
  party_id uuid,
  rule_id uuid,
  unique (entry_id, line_no),
  check (debit >= 0 and credit >= 0 and (debit = 0) <> (credit = 0)),
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id),
  foreign key (tenant_id, account_id) references fin_accounts (tenant_id, id) on delete restrict,
  foreign key (tenant_id, cost_centre_id) references fin_cost_centres (tenant_id, id)
);
create index if not exists fin_entry_lines_account on fin_entry_lines (tenant_id, account_id, entry_date);
create index if not exists fin_entry_lines_entry on fin_entry_lines (tenant_id, entry_id);
create index if not exists fin_entry_lines_party on fin_entry_lines (tenant_id, party_type, party_id, entry_date);
create index if not exists fin_entry_lines_project on fin_entry_lines (tenant_id, project_id) where project_id is not null;
create index if not exists fin_entry_lines_cc on fin_entry_lines (tenant_id, cost_centre_id) where cost_centre_id is not null;
alter table fin_entry_lines enable row level security;

create table if not exists fin_open_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  control text not null check (control in ('ar','ap')),
  party_type text not null check (party_type in ('account','supplier')),
  party_id uuid not null,
  doc_type text not null check (doc_type in ('invoice','credit_note','debit_note','payment','supplier_bill','supplier_credit','retention','journal','opening')),
  doc_id uuid,
  doc_ref text not null,
  doc_date date not null,
  due_date date not null,
  currency text not null,
  amount numeric(18,3) not null check (amount <> 0),
  amount_base numeric(18,3) not null,
  open_amount numeric(18,3) not null,
  entry_id uuid not null,
  project_id uuid references contract_projects(id),
  status text not null default 'open' check (status in ('open','settled','void')),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (abs(open_amount) <= abs(amount) and (open_amount = 0 or sign(open_amount) = sign(amount))),
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id)
);
create index if not exists fin_open_items_open on fin_open_items (tenant_id, control, party_id) where status = 'open';
create index if not exists fin_open_items_doc on fin_open_items (tenant_id, doc_type, doc_id);
alter table fin_open_items enable row level security;

create table if not exists fin_allocations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  debit_item_id uuid not null,
  credit_item_id uuid not null,
  amount numeric(18,3) not null check (amount > 0),
  alloc_date date not null,
  fx_diff_base numeric(18,3) not null default 0,
  fx_entry_id uuid,
  status text not null default 'active' check (status in ('active','undone')),
  created_by uuid,
  undone_by uuid,
  undone_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, debit_item_id) references fin_open_items (tenant_id, id),
  foreign key (tenant_id, credit_item_id) references fin_open_items (tenant_id, id)
);
create index if not exists fin_allocations_debit on fin_allocations (tenant_id, debit_item_id);
create index if not exists fin_allocations_credit on fin_allocations (tenant_id, credit_item_id);
alter table fin_allocations enable row level security;

create table if not exists fin_tax_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  entry_id uuid not null,
  entry_date date not null,
  direction text not null check (direction in ('output','input')),
  category text not null check (category in ('S','Z','E','O')),
  rate numeric(5,2) not null default 0,
  treatment text not null default 'domestic' check (treatment in ('domestic','export','import_customs','reverse_charge')),
  taxable_base numeric(18,3) not null,
  vat_base numeric(18,3) not null,
  doc_type text,
  doc_id uuid,
  doc_ref text,
  party_type text,
  party_id uuid,
  entity_id text,
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id)
);
create index if not exists fin_tax_lines_date on fin_tax_lines (tenant_id, entry_date, direction);
alter table fin_tax_lines enable row level security;

create table if not exists fin_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  source_type text not null check (source_type in ('invoice','stock_document')),
  source_id uuid not null,
  event text not null,
  status text not null default 'pending' check (status in ('pending','done','skipped','failed')),
  attempts int not null default 0,
  error text,
  entry_id uuid,
  actor_id uuid,
  updated_at timestamptz not null default now(),
  unique (tenant_id, source_type, source_id, event)
);
create index if not exists fin_queue_status on fin_queue (tenant_id, status, created_at);
alter table fin_queue enable row level security;

-- ---------------------------------------------------------------- group D: manual journals
create table if not exists fin_journals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  ref text not null,
  type_id uuid,
  journal_date date not null,
  description text check (char_length(description) <= 300),
  status text not null default 'draft' check (status in ('draft','submitted','posted','rejected','reversed')),
  entity_id text,
  currency text,
  fx_rate numeric(18,8) not null default 1,
  auto_reverse_date date,
  source_type text check (source_type in ('bank_statement_line','import','copy','direct')),
  source_id uuid,
  entry_id uuid,
  created_by uuid,
  submitted_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  reject_reason text,
  custom_data jsonb,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ref),
  foreign key (tenant_id, type_id) references fin_document_types (tenant_id, id),
  foreign key (tenant_id, entry_id) references fin_entries (tenant_id, id)
);
create index if not exists fin_journals_status on fin_journals (tenant_id, status, journal_date desc);
alter table fin_journals enable row level security;
drop policy if exists "fin_journals: tenant read" on fin_journals;
create policy "fin_journals: tenant read" on fin_journals for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists fin_journal_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  journal_id uuid not null,
  line_no int not null,
  account_id uuid not null,
  debit numeric(18,3) not null default 0 check (debit >= 0),
  credit numeric(18,3) not null default 0 check (credit >= 0),
  description text,
  cost_centre_id uuid,
  project_id uuid references contract_projects(id),
  party_type text check (party_type in ('account','supplier')),
  party_id uuid,
  due_date date,
  unique (journal_id, line_no),
  foreign key (tenant_id, journal_id) references fin_journals (tenant_id, id) on delete cascade,
  foreign key (tenant_id, account_id) references fin_accounts (tenant_id, id),
  foreign key (tenant_id, cost_centre_id) references fin_cost_centres (tenant_id, id)
);
alter table fin_journal_lines enable row level security;
drop policy if exists "fin_journal_lines: tenant read" on fin_journal_lines;
create policy "fin_journal_lines: tenant read" on fin_journal_lines for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- ---------------------------------------------------------------- triggers
-- Nothing in the ledger is ever changed, for any role. The one exception is linking an entry to its reversal, inside a
-- fin_* function. A row may go when its workspace is being deleted (the cascade from tenants).
create or replace function fin_ledger_immutable() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from tenants where id = old.tenant_id) then
    return old;
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'fin_entries' and current_setting('bpm.fin_writer', true) = 'on'
     and old.reversed_by_id is null and new.reversed_by_id is not null
     and (to_jsonb(old) - 'reversed_by_id') = (to_jsonb(new) - 'reversed_by_id') then
    return new;
  end if;
  raise exception using errcode = '42501', message = 'FN007: the ledger cannot be changed; post a reversal';
end $$;
revoke all on function fin_ledger_immutable() from public, anon, authenticated;
drop trigger if exists fin_entries_immutable on fin_entries;
create trigger fin_entries_immutable before update or delete on fin_entries for each row execute function fin_ledger_immutable();
drop trigger if exists fin_entry_lines_immutable on fin_entry_lines;
create trigger fin_entry_lines_immutable before update or delete on fin_entry_lines for each row execute function fin_ledger_immutable();
revoke truncate on fin_entries, fin_entry_lines from public, anon, authenticated;

create or replace function fin_entry_balanced() returns trigger
language plpgsql set search_path = public as $$
declare v_d numeric; v_c numeric;
begin
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_d, v_c from fin_entry_lines where entry_id = new.entry_id;
  if v_d <> v_c then
    raise exception using errcode = 'P0001', message = 'FN001: entry does not balance';
  end if;
  return null;
end $$;
revoke all on function fin_entry_balanced() from public, anon, authenticated;
drop trigger if exists fin_entry_balanced on fin_entry_lines;
create constraint trigger fin_entry_balanced after insert on fin_entry_lines
  deferrable initially deferred for each row execute function fin_entry_balanced();

-- Type, control and code of a used account are history; the account is deactivated, never deleted.
create or replace function fin_accounts_guard() returns trigger
language plpgsql set search_path = public as $$
declare v_used boolean;
begin
  if tg_op = 'DELETE' and not exists (select 1 from tenants where id = old.tenant_id) then return old; end if;
  v_used := exists (select 1 from fin_entry_lines where tenant_id = old.tenant_id and account_id = old.id)
         or exists (select 1 from fin_journal_lines where tenant_id = old.tenant_id and account_id = old.id)
         or exists (select 1 from fin_account_roles where tenant_id = old.tenant_id and account_id = old.id);
  if not v_used then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception using errcode = 'P0001', message = 'FN003: this account is in use; deactivate it instead';
  end if;
  if new.type <> old.type or new.code <> old.code or coalesce(new.control, '') <> coalesce(old.control, '') then
    raise exception using errcode = 'P0001', message = 'FN003: type, control and code cannot change once the account is in use';
  end if;
  return new;
end $$;
revoke all on function fin_accounts_guard() from public, anon, authenticated;
drop trigger if exists fin_accounts_guard on fin_accounts;
create trigger fin_accounts_guard before update or delete on fin_accounts for each row execute function fin_accounts_guard();

-- ---------------------------------------------------------------- helpers
create or replace function fin_raise(p_code text, p_text text) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = p_code || ': ' || p_text;
end $$;
revoke all on function fin_raise(text, text) from public, anon, authenticated;
grant execute on function fin_raise(text, text) to service_role;

-- A fiscal year of twelve monthly periods, starting on p_start (the first of a month).
create or replace function fin_add_year(p_tenant uuid, p_start date) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_year uuid; v_end date := (p_start + interval '12 months' - interval '1 day')::date; v_m date; i int;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  select id into v_year from fin_fiscal_years where tenant_id = p_tenant and start_date = p_start;
  if found then return v_year; end if;
  insert into fin_fiscal_years (tenant_id, name, start_date, end_date)
  values (p_tenant, 'FY' || extract(year from v_end)::int, p_start, v_end) returning id into v_year;
  for i in 0..11 loop
    v_m := (p_start + make_interval(months => i))::date;
    insert into fin_periods (tenant_id, year_id, period_no, name, start_date, end_date)
    values (p_tenant, v_year, i + 1, to_char(v_m, 'Mon YYYY'), v_m, (v_m + interval '1 month' - interval '1 day')::date)
    on conflict (tenant_id, start_date) do nothing;
  end loop;
  return v_year;
end $$;
revoke all on function fin_add_year(uuid, date) from public, anon, authenticated;
grant execute on function fin_add_year(uuid, date) to service_role;

-- The next number of a document series: JV-000001, RCT-000001 ... Gapless per workspace.
create or replace function fin_next_ref(p_tenant uuid, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v_no bigint;
begin
  if p_prefix !~ '^[A-Z][A-Z0-9]{1,9}$' then perform fin_raise('FN006', 'a number prefix is two to ten capitals'); end if;
  insert into fin_counters (tenant_id, series, last_no) values (p_tenant, p_prefix, 1)
  on conflict (tenant_id, series) do update set last_no = fin_counters.last_no + 1
  returning last_no into v_no;
  return p_prefix || '-' || lpad(v_no::text, 6, '0');
end $$;
revoke all on function fin_next_ref(uuid, text) from public, anon, authenticated;
grant execute on function fin_next_ref(uuid, text) to service_role;

-- ---------------------------------------------------------------- fin_post: the only writer of the ledger
create or replace function fin_post(p_tenant uuid, p_header jsonb, p_lines jsonb, p_items jsonb, p_tax jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_books fin_books; v_period fin_periods; v_acc fin_accounts; l jsonb;
  v_src text := p_header ->> 'source_type';
  v_sid uuid := nullif(p_header ->> 'source_id', '')::uuid;
  v_event text := p_header ->> 'event';
  v_date date := (p_header ->> 'entry_date')::date;
  v_rev uuid := nullif(p_header ->> 'reverses_id', '')::uuid;
  v_ctrl boolean := coalesce((p_header ->> 'controller')::boolean, false);
  v_shift boolean := false; v_id uuid; v_no bigint; v_dr numeric := 0; v_cr numeric := 0; v_d numeric; v_c numeric;
  v_party uuid; v_ptype text;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));

  select * into v_books from fin_books where tenant_id = p_tenant;
  if not found or v_books.status <> 'active' then perform fin_raise('FN004', 'the books are not set up or are paused'); end if;
  if v_books.owner = 'erp' then perform fin_raise('FN008', 'the ERP keeps the books for this workspace'); end if;
  if v_date is null then perform fin_raise('FN002', 'a posting date is needed'); end if;
  if v_date < v_books.go_live_date and v_src <> 'opening' then perform fin_raise('FN004', 'the date is before the go-live date of the books'); end if;

  if v_sid is not null and v_rev is null then
    select id into v_id from fin_entries
     where tenant_id = p_tenant and source_type = v_src and source_id = v_sid and event = v_event and reverses_id is null;
    if found then return v_id; end if;
  end if;

  select * into v_period from fin_periods where tenant_id = p_tenant and v_date between start_date and end_date;
  -- Opening balances sit the day before go-live, usually before the first year: they belong to the first period.
  if not found and v_src = 'opening' and v_date < v_books.go_live_date then
    select * into v_period from fin_periods where tenant_id = p_tenant order by start_date limit 1;
  end if;
  if not found then perform fin_raise('FN002', 'there is no period for ' || v_date); end if;
  if v_period.status = 'locked' then perform fin_raise('FN002', 'the period ' || v_period.name || ' is locked'); end if;
  if v_period.status = 'closed' and not v_ctrl then
    if v_src = 'journal' then perform fin_raise('FN002', 'the period ' || v_period.name || ' is closed'); end if;
    select * into v_period from fin_periods where tenant_id = p_tenant and start_date > v_date and status = 'open' order by start_date limit 1;
    if not found then perform fin_raise('FN002', 'no open period after ' || v_date); end if;
    v_date := v_period.start_date; v_shift := true;
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    perform fin_raise('FN001', 'nothing to post');
  end if;
  for l in select value from jsonb_array_elements(p_lines) loop
    select * into v_acc from fin_accounts where tenant_id = p_tenant and id = nullif(l ->> 'account_id', '')::uuid;
    if not found or not v_acc.active or v_acc.is_heading then
      perform fin_raise('FN003', 'account unknown, inactive or a heading');
    end if;
    if v_acc.control = 'inventory' and v_src not in ('stock_document', 'opening') then
      perform fin_raise('FN003', 'account ' || v_acc.code || ' is posted by stock documents only');
    end if;
    v_party := nullif(l ->> 'party_id', '')::uuid; v_ptype := l ->> 'party_type';
    if v_acc.control in ('ar', 'ap') and v_party is null then
      perform fin_raise('FN005', 'a line on ' || v_acc.code || ' needs a customer or supplier');
    end if;
    if v_acc.control = 'ar' and coalesce(v_ptype, '') <> 'account' then perform fin_raise('FN005', 'a receivable line needs a customer'); end if;
    if v_acc.control = 'ap' and coalesce(v_ptype, '') <> 'supplier' then perform fin_raise('FN005', 'a payable line needs a supplier'); end if;
    if v_party is not null then
      if v_ptype = 'account' and not exists (select 1 from accounts where id = v_party and tenant_id = p_tenant) then
        perform fin_raise('FN005', 'the customer is not in this workspace');
      elsif v_ptype = 'supplier' and not exists (select 1 from suppliers where id = v_party and tenant_id = p_tenant) then
        perform fin_raise('FN005', 'the supplier is not in this workspace');
      elsif v_ptype is null or v_ptype not in ('account', 'supplier') then
        perform fin_raise('FN005', 'unknown party type');
      end if;
    end if;
    if nullif(l ->> 'cost_centre_id', '') is not null and not exists (
      select 1 from fin_cost_centres where tenant_id = p_tenant and id = (l ->> 'cost_centre_id')::uuid and active) then
      perform fin_raise('FN009', 'cost centre unknown or inactive');
    end if;
    if nullif(l ->> 'project_id', '') is not null and not exists (
      select 1 from contract_projects where tenant_id = p_tenant and id = (l ->> 'project_id')::uuid) then
      perform fin_raise('FN009', 'project unknown');
    end if;
    v_d := coalesce((l ->> 'debit')::numeric, 0); v_c := coalesce((l ->> 'credit')::numeric, 0);
    if v_d < 0 or v_c < 0 or (v_d = 0) = (v_c = 0) then perform fin_raise('FN001', 'each line is a debit or a credit above zero'); end if;
    v_dr := v_dr + v_d; v_cr := v_cr + v_c;
  end loop;
  if v_dr <> v_cr or v_dr <= 0 then perform fin_raise('FN001', 'entry does not balance (' || v_dr || ' / ' || v_cr || ')'); end if;

  insert into fin_counters (tenant_id, series, last_no) values (p_tenant, 'JE', 1)
  on conflict (tenant_id, series) do update set last_no = fin_counters.last_no + 1
  returning last_no into v_no;

  insert into fin_entries (tenant_id, ref, entry_date, period_id, source_type, source_id, event, source_ref, description, entity_id,
                           currency, fx_rate, total, date_shifted, reverses_id, via, posted_by)
  values (p_tenant, 'JE-' || lpad(v_no::text, 6, '0'), v_date, v_period.id, v_src, v_sid, v_event, p_header ->> 'source_ref',
          left(p_header ->> 'description', 300), nullif(p_header ->> 'entity_id', ''),
          coalesce(nullif(p_header ->> 'currency', ''), v_books.base_currency), coalesce((p_header ->> 'fx_rate')::numeric, 1),
          v_dr, v_shift, v_rev, coalesce(nullif(p_header ->> 'via', ''), 'app'), nullif(p_header ->> 'posted_by', '')::uuid)
  returning id into v_id;

  insert into fin_entry_lines (tenant_id, entry_id, line_no, entry_date, account_id, debit, credit, amount_cur, description,
                               cost_centre_id, project_id, party_type, party_id, rule_id)
  select p_tenant, v_id, coalesce((x.value ->> 'line_no')::int, x.ord::int), v_date, (x.value ->> 'account_id')::uuid,
         coalesce((x.value ->> 'debit')::numeric, 0), coalesce((x.value ->> 'credit')::numeric, 0), (x.value ->> 'amount_cur')::numeric,
         x.value ->> 'description', nullif(x.value ->> 'cost_centre_id', '')::uuid, nullif(x.value ->> 'project_id', '')::uuid,
         nullif(x.value ->> 'party_type', ''), nullif(x.value ->> 'party_id', '')::uuid, nullif(x.value ->> 'rule_id', '')::uuid
  from jsonb_array_elements(p_lines) with ordinality as x(value, ord);

  if p_items is not null and jsonb_typeof(p_items) = 'array' then
    for l in select value from jsonb_array_elements(p_items) loop
      v_party := (l ->> 'party_id')::uuid; v_ptype := l ->> 'party_type';
      if (l ->> 'control') = 'ar' and (v_ptype <> 'account' or not exists (select 1 from accounts where id = v_party and tenant_id = p_tenant)) then
        perform fin_raise('FN005', 'the customer is not in this workspace');
      end if;
      if (l ->> 'control') = 'ap' and (v_ptype <> 'supplier' or not exists (select 1 from suppliers where id = v_party and tenant_id = p_tenant)) then
        perform fin_raise('FN005', 'the supplier is not in this workspace');
      end if;
      insert into fin_open_items (tenant_id, control, party_type, party_id, doc_type, doc_id, doc_ref, doc_date, due_date, currency,
                                  amount, amount_base, open_amount, entry_id, project_id)
      values (p_tenant, l ->> 'control', v_ptype, v_party, l ->> 'doc_type', nullif(l ->> 'doc_id', '')::uuid, l ->> 'doc_ref',
              coalesce((l ->> 'doc_date')::date, v_date), coalesce((l ->> 'due_date')::date, v_date),
              coalesce(nullif(l ->> 'currency', ''), v_books.base_currency), (l ->> 'amount')::numeric, (l ->> 'amount_base')::numeric,
              (l ->> 'amount')::numeric, v_id, nullif(l ->> 'project_id', '')::uuid);
    end loop;
  end if;

  if p_tax is not null and jsonb_typeof(p_tax) = 'array' then
    insert into fin_tax_lines (tenant_id, entry_id, entry_date, direction, category, rate, treatment, taxable_base, vat_base,
                               doc_type, doc_id, doc_ref, party_type, party_id, entity_id)
    select p_tenant, v_id, v_date, t.value ->> 'direction', t.value ->> 'category', coalesce((t.value ->> 'rate')::numeric, 0),
           coalesce(nullif(t.value ->> 'treatment', ''), 'domestic'), (t.value ->> 'taxable_base')::numeric, (t.value ->> 'vat_base')::numeric,
           t.value ->> 'doc_type', nullif(t.value ->> 'doc_id', '')::uuid, t.value ->> 'doc_ref', nullif(t.value ->> 'party_type', ''),
           nullif(t.value ->> 'party_id', '')::uuid, nullif(t.value ->> 'entity_id', '')
    from jsonb_array_elements(p_tax) as t(value);
  end if;

  return v_id;
end $$;
revoke all on function fin_post(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function fin_post(uuid, jsonb, jsonb, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------- fin_setup
-- p_books: { base_currency, fy_start_month, go_live_date, country, vat_scheme, owner, settings }
-- p_accounts: [{ code, name, type, subtype, control, active }]; p_roles: [{ role, code }];
-- p_rules: [{ event, amount_key, side, role, match, seq }]. With owner 'erp' only the books row is made (design section 13).
create or replace function fin_setup(p_tenant uuid, p_books jsonb, p_accounts jsonb, p_roles jsonb, p_rules jsonb, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_live date := (p_books ->> 'go_live_date')::date; v_m int := coalesce((p_books ->> 'fy_start_month')::int, 1); v_start date;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  if exists (select 1 from fin_books where tenant_id = p_tenant) then perform fin_raise('FN006', 'the books are already set up'); end if;
  if v_live is null then perform fin_raise('FN004', 'a go-live date is needed'); end if;

  insert into fin_books (tenant_id, owner, base_currency, fy_start_month, go_live_date, country, vat_scheme, settings, updated_by)
  values (p_tenant, coalesce(nullif(p_books ->> 'owner', ''), 'bpmsquare'), p_books ->> 'base_currency', v_m, v_live,
          coalesce(nullif(p_books ->> 'country', ''), 'SA'), coalesce(nullif(p_books ->> 'vat_scheme', ''), 'ksa'),
          coalesce(p_books -> 'settings', '{}'::jsonb), p_user);
  if coalesce(p_books ->> 'owner', 'bpmsquare') = 'erp' then return; end if;

  insert into fin_accounts (tenant_id, code, name, type, subtype, control, active)
  select p_tenant, a ->> 'code', a ->> 'name', a ->> 'type', a ->> 'subtype', nullif(a ->> 'control', ''), coalesce((a ->> 'active')::boolean, true)
  from jsonb_array_elements(coalesce(p_accounts, '[]'::jsonb)) a
  on conflict (tenant_id, code) do nothing;

  insert into fin_account_roles (tenant_id, role, account_id)
  select p_tenant, r ->> 'role', fa.id
  from jsonb_array_elements(coalesce(p_roles, '[]'::jsonb)) r
  join fin_accounts fa on fa.tenant_id = p_tenant and fa.code = r ->> 'code'
  on conflict (tenant_id, role) do nothing;

  insert into fin_posting_rules (tenant_id, event, amount_key, side, role, match, seq)
  select p_tenant, r ->> 'event', r ->> 'amount_key', r ->> 'side', r ->> 'role', coalesce(r -> 'match', '{}'::jsonb), coalesce((r ->> 'seq')::int, 0)
  from jsonb_array_elements(coalesce(p_rules, '[]'::jsonb)) r;

  insert into fin_document_types (tenant_id, object, kind, name, prefix, settings, is_default, sort_order) values
    (p_tenant, 'journal', 'general', 'General journal', 'JV', '{"approval":"inherit","auto_reverse":false}', true, 1),
    (p_tenant, 'journal', 'accrual', 'Accrual', 'ACC', '{"approval":"inherit","auto_reverse":true}', true, 2),
    (p_tenant, 'bill', 'bill', 'Supplier bill', 'BILL', '{"po_required":false}', true, 3),
    (p_tenant, 'bill', 'credit', 'Supplier credit', 'SCN', '{}', true, 4),
    (p_tenant, 'payment', 'receipt', 'Receipt', 'RCT', '{}', true, 5),
    (p_tenant, 'payment', 'payment', 'Payment', 'PAY', '{}', true, 6)
  on conflict (tenant_id, object, name) do nothing;

  insert into fin_cost_centres (tenant_id, code, name) values (p_tenant, 'GEN', 'General') on conflict (tenant_id, code) do nothing;

  v_start := make_date(extract(year from v_live)::int, v_m, 1);
  if v_start > v_live then v_start := (v_start - interval '1 year')::date; end if;
  perform fin_add_year(p_tenant, v_start);
  perform fin_add_year(p_tenant, (v_start + interval '1 year')::date);
end $$;
revoke all on function fin_setup(uuid, jsonb, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function fin_setup(uuid, jsonb, jsonb, jsonb, jsonb, uuid) to service_role;

create or replace function fin_new_year(p_tenant uuid, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_next date;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  select max(end_date) + 1 into v_next from fin_fiscal_years where tenant_id = p_tenant;
  if v_next is null then perform fin_raise('FN004', 'the books are not set up'); end if;
  return fin_add_year(p_tenant, v_next);
end $$;
revoke all on function fin_new_year(uuid, uuid) from public, anon, authenticated;
grant execute on function fin_new_year(uuid, uuid) to service_role;

-- ---------------------------------------------------------------- reversal
create or replace function fin_reverse(p_tenant uuid, p_entry_id uuid, p_date date, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_e fin_entries; v_lines jsonb; v_tax jsonb; v_new uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_e from fin_entries where tenant_id = p_tenant and id = p_entry_id;
  if not found then perform fin_raise('FN007', 'entry not found'); end if;
  if v_e.reversed_by_id is not null then perform fin_raise('FN007', 'this entry is already reversed'); end if;
  if v_e.reverses_id is not null then perform fin_raise('FN007', 'a reversal cannot be reversed'); end if;
  if exists (select 1 from fin_allocations a join fin_open_items o on o.tenant_id = a.tenant_id and o.id in (a.debit_item_id, a.credit_item_id)
             where a.tenant_id = p_tenant and o.entry_id = p_entry_id and a.status = 'active') then
    perform fin_raise('FN007', 'undo the allocations of this entry first');
  end if;

  select jsonb_agg(jsonb_build_object('line_no', line_no, 'account_id', account_id, 'debit', credit, 'credit', debit,
           'amount_cur', -amount_cur, 'description', description, 'cost_centre_id', cost_centre_id, 'project_id', project_id,
           'party_type', party_type, 'party_id', party_id, 'rule_id', rule_id) order by line_no)
    into v_lines from fin_entry_lines where tenant_id = p_tenant and entry_id = p_entry_id;
  select coalesce(jsonb_agg(jsonb_build_object('direction', direction, 'category', category, 'rate', rate, 'treatment', treatment,
           'taxable_base', -taxable_base, 'vat_base', -vat_base, 'doc_type', doc_type, 'doc_id', doc_id, 'doc_ref', doc_ref,
           'party_type', party_type, 'party_id', party_id, 'entity_id', entity_id)), '[]'::jsonb)
    into v_tax from fin_tax_lines where tenant_id = p_tenant and entry_id = p_entry_id;

  v_new := fin_post(p_tenant, jsonb_build_object('entry_date', coalesce(p_date, current_date), 'source_type', v_e.source_type,
             'source_id', v_e.source_id, 'event', v_e.event, 'source_ref', v_e.source_ref,
             'description', left(coalesce(p_note, 'Reversal of ' || v_e.ref), 300), 'entity_id', v_e.entity_id,
             'currency', v_e.currency, 'fx_rate', v_e.fx_rate, 'reverses_id', p_entry_id, 'via', 'app', 'posted_by', p_user),
             v_lines, '[]'::jsonb, v_tax);
  update fin_entries set reversed_by_id = v_new where tenant_id = p_tenant and id = p_entry_id;
  update fin_open_items set status = 'void', open_amount = 0, updated_at = now() where tenant_id = p_tenant and entry_id = p_entry_id;
  return v_new;
end $$;
revoke all on function fin_reverse(uuid, uuid, date, uuid, text) from public, anon, authenticated;
grant execute on function fin_reverse(uuid, uuid, date, uuid, text) to service_role;

-- ---------------------------------------------------------------- manual journals
create or replace function fin_post_journal(p_tenant uuid, p_journal_id uuid, p_user uuid, p_controller boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_j fin_journals; v_books fin_books; v_type fin_document_types; v_approval text; v_lines jsonb; v_items jsonb; v_entry uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_j from fin_journals where tenant_id = p_tenant and id = p_journal_id for update;
  if not found then perform fin_raise('FN006', 'journal not found'); end if;
  select * into v_books from fin_books where tenant_id = p_tenant;
  if not found then perform fin_raise('FN004', 'the books are not set up'); end if;
  select * into v_type from fin_document_types where tenant_id = p_tenant and id = v_j.type_id;
  v_approval := coalesce(nullif(v_type.settings ->> 'approval', 'inherit'), v_books.settings ->> 'journal_approval', 'always');
  if v_j.status = 'submitted' then
    null;
  elsif v_j.status = 'draft' and v_approval = 'none' then
    null;
  else
    perform fin_raise('FN006', 'the journal is ' || v_j.status);
  end if;
  if v_approval <> 'none' and p_user = v_j.created_by and not coalesce((v_books.settings ->> 'allow_own_approval')::boolean, false) then
    perform fin_raise('FN011', 'the person who made the journal cannot approve it');
  end if;

  select jsonb_agg(jsonb_build_object('line_no', jl.line_no, 'account_id', jl.account_id, 'debit', jl.debit, 'credit', jl.credit,
           'amount_cur', jl.debit - jl.credit, 'description', jl.description, 'cost_centre_id', jl.cost_centre_id,
           'project_id', jl.project_id, 'party_type', jl.party_type, 'party_id', jl.party_id) order by jl.line_no),
         coalesce(jsonb_agg(jsonb_build_object('control', fa.control, 'party_type', jl.party_type, 'party_id', jl.party_id,
           'doc_type', 'journal', 'doc_id', v_j.id, 'doc_ref', v_j.ref, 'doc_date', v_j.journal_date,
           'due_date', coalesce(jl.due_date, v_j.journal_date), 'currency', coalesce(v_j.currency, v_books.base_currency),
           'amount', jl.debit - jl.credit, 'amount_base', jl.debit - jl.credit, 'project_id', jl.project_id))
           filter (where fa.control in ('ar', 'ap') and jl.debit <> jl.credit), '[]'::jsonb)
    into v_lines, v_items
    from fin_journal_lines jl join fin_accounts fa on fa.tenant_id = jl.tenant_id and fa.id = jl.account_id
   where jl.tenant_id = p_tenant and jl.journal_id = p_journal_id;

  v_entry := fin_post(p_tenant, jsonb_build_object('entry_date', v_j.journal_date, 'source_type', 'journal', 'source_id', v_j.id,
               'event', 'journal.manual', 'source_ref', v_j.ref, 'description', v_j.description, 'entity_id', v_j.entity_id,
               'currency', coalesce(v_j.currency, v_books.base_currency), 'fx_rate', v_j.fx_rate, 'via', 'app', 'posted_by', p_user,
               'controller', p_controller), v_lines, v_items, '[]'::jsonb);
  update fin_journals set status = 'posted', entry_id = v_entry, approved_by = p_user, approved_at = now(), updated_at = now()
   where tenant_id = p_tenant and id = p_journal_id;
  if v_j.auto_reverse_date is not null then
    perform fin_reverse(p_tenant, v_entry, v_j.auto_reverse_date, p_user, 'Automatic reversal of ' || v_j.ref);
  end if;
  return v_entry;
end $$;
revoke all on function fin_post_journal(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function fin_post_journal(uuid, uuid, uuid, boolean) to service_role;

create or replace function fin_reverse_journal(p_tenant uuid, p_journal_id uuid, p_date date, p_user uuid, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_j fin_journals; v_new uuid;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  select * into v_j from fin_journals where tenant_id = p_tenant and id = p_journal_id for update;
  if not found or v_j.status <> 'posted' or v_j.entry_id is null then perform fin_raise('FN006', 'only a posted journal can be reversed'); end if;
  v_new := fin_reverse(p_tenant, v_j.entry_id, p_date, p_user, p_note);
  update fin_journals set status = 'reversed', updated_at = now() where tenant_id = p_tenant and id = p_journal_id;
  return v_new;
end $$;
revoke all on function fin_reverse_journal(uuid, uuid, date, uuid, text) from public, anon, authenticated;
grant execute on function fin_reverse_journal(uuid, uuid, date, uuid, text) to service_role;

-- ---------------------------------------------------------------- periods
-- A period closes only when nothing is waiting to post; locked -> closed is checked for an admin in the route.
create or replace function fin_set_period(p_tenant uuid, p_period_id uuid, p_status text, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_p fin_periods;
begin
  perform set_config('bpm.fin_writer', 'on', true);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':fin', 0));
  select * into v_p from fin_periods where tenant_id = p_tenant and id = p_period_id for update;
  if not found then perform fin_raise('FN002', 'period not found'); end if;
  if p_status not in ('open', 'closed', 'locked') then perform fin_raise('FN006', 'unknown period status'); end if;
  if p_status in ('closed', 'locked') and v_p.status = 'open' and exists (
    select 1 from fin_queue where tenant_id = p_tenant and status in ('pending', 'failed') and created_at::date <= v_p.end_date) then
    perform fin_raise('FN006', 'documents are still waiting to post; post or fix them first');
  end if;
  update fin_periods set status = p_status,
         closed_by = case when p_status = 'open' then null else p_user end,
         closed_at = case when p_status = 'open' then null else now() end
   where tenant_id = p_tenant and id = p_period_id;
end $$;
revoke all on function fin_set_period(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function fin_set_period(uuid, uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------- reports
create or replace function fin_trial_balance(p_tenant uuid, p_from date, p_to date, p_cost_centre uuid, p_project uuid, p_entity text)
returns table (account_id uuid, opening numeric, debit numeric, credit numeric, closing numeric)
language sql stable security definer set search_path = public as $$
  select l.account_id,
         coalesce(sum(l.debit - l.credit) filter (where l.entry_date < p_from), 0),
         coalesce(sum(l.debit) filter (where l.entry_date >= p_from), 0),
         coalesce(sum(l.credit) filter (where l.entry_date >= p_from), 0),
         coalesce(sum(l.debit - l.credit), 0)
    from fin_entry_lines l
    join fin_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
   where l.tenant_id = p_tenant and l.entry_date <= p_to
     and (p_cost_centre is null or l.cost_centre_id = p_cost_centre)
     and (p_project is null or l.project_id = p_project)
     and (p_entity is null or e.entity_id = p_entity)
   group by l.account_id
$$;
revoke all on function fin_trial_balance(uuid, date, date, uuid, uuid, text) from public, anon, authenticated;
grant execute on function fin_trial_balance(uuid, date, date, uuid, uuid, text) to service_role;

-- Open at a date = amount minus the allocations made on or before it that were not undone by then; an item whose entry was
-- reversed on or before the date is gone.
create or replace function fin_ageing(p_tenant uuid, p_control text, p_as_of date)
returns table (party_id uuid, item_id uuid, doc_type text, doc_ref text, doc_date date, due_date date, currency text,
               open_at_date numeric, open_base numeric, bucket int)
language sql stable security definer set search_path = public as $$
  select x.party_id, x.id, x.doc_type, x.doc_ref, x.doc_date, x.due_date, x.currency, x.open_at_date,
         round(x.open_at_date * x.amount_base / x.amount, 3), x.bucket
  from (
    select o.party_id, o.id, o.amount, o.amount_base, o.doc_type, o.doc_ref, o.doc_date, o.due_date, o.currency,
           o.amount - sign(o.amount) * coalesce((
             select sum(a.amount) from fin_allocations a
              where a.tenant_id = p_tenant and (a.debit_item_id = o.id or a.credit_item_id = o.id) and a.alloc_date <= p_as_of
                and (a.status = 'active' or a.undone_at::date > p_as_of)), 0) as open_at_date,
           case when o.due_date >= p_as_of then 0 when p_as_of - o.due_date <= 30 then 1 when p_as_of - o.due_date <= 60 then 2
                when p_as_of - o.due_date <= 90 then 3 else 4 end as bucket
      from fin_open_items o
      join fin_entries e on e.tenant_id = o.tenant_id and e.id = o.entry_id
      left join fin_entries r on r.tenant_id = e.tenant_id and r.id = e.reversed_by_id
     where o.tenant_id = p_tenant and o.control = p_control and o.doc_date <= p_as_of and e.entry_date <= p_as_of
       and (r.id is null or r.entry_date > p_as_of)
  ) x where x.open_at_date <> 0
$$;
revoke all on function fin_ageing(uuid, text, date) from public, anon, authenticated;
grant execute on function fin_ageing(uuid, text, date) to service_role;
