-- 0295_zatca_direct.sql
--
-- Saudi e-invoicing, direct connection to ZATCA (Fatoora Phase 2). Design docs/design/zatca-direct.md sections 6, 7 and 9.
-- Hand-applied by the owner, after 0219 (it extends 0219's tables, counter and guard). Additive and idempotent.
--
-- 1. einvoice_units: one row per seller entity and ZATCA environment (sandbox, simulation, production). Holds the unit's
--    sealed private key and its sealed CSID tokens and secrets. RLS on with deliberately NO policy: only the service role
--    reaches it (the 2026-10-21 lesson -- an admin check in a route does not protect a table a member can reach through
--    PostgREST).
-- 2. einvoice_documents: one row per XML sent to ZATCA for an invoice. RLS on with a tenant SELECT policy only: a member
--    may read what the invoice itself already shows, never write "cleared".
-- 3. invoices gains einvoice_status / einvoice_document_id / einvoice_env; invoice_lines gains vat_exemption_code.
-- 4. einvoice_append_document(): compare-and-append on the chain (counter row locked, expected counter and previous hash
--    checked, then counter + document + chain head + invoice written in one transaction; 40001 when another invoice got
--    there first). einvoice_set_status(): writes an outcome on the document and its copy on the invoice in one
--    transaction. einvoice_release_test_documents(): unlocks invoices issued on sandbox or simulation (never production).
--    All three: execute for service_role only.
-- 5. Locking: an invoice whose einvoice_status is prepared, submitted, cleared, reported or failed keeps its content
--    (the fields the XML was built from), cannot be deleted, and its lines cannot change. Enforced for every role; only
--    the three functions above lift it, for the length of their own transaction (bpm.einvoice_writer).
--
-- No change to tenants, so no column grant is needed (tenantsColumnGrants.test.ts). Until this runs, the app treats ZATCA
-- as "not set up" (42P01 / 42703 / 42883 are read as pending) and E1 behaves exactly as before.

-- -- 1. Units (service role only) ---------------------------------------------------------------------------------------
create table if not exists einvoice_units (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null references tenants(id) on delete cascade,
  seller_key             text not null,
  environment            text not null check (environment in ('sandbox', 'simulation', 'production')),
  is_current             boolean not null default true,
  status                 text not null default 'draft' check (status in ('draft', 'compliance', 'active', 'error', 'expired', 'disconnected')),
  step                   text not null default 'csr' check (step in ('csr', 'ccsid', 'checks', 'pcsid', 'done')),
  common_name            text,
  egs_serial             text,
  invoice_types          text check (invoice_types in ('1100', '1000', '0100')),
  location               text,
  industry               text,
  vat_number             text,
  private_key            text,
  csr_pem                text,
  compliance_request_id  text,
  compliance_token       text,
  compliance_secret      text,
  compliance_cert_pem    text,
  production_token       text,
  production_secret      text,
  certificate_pem        text,
  cert_serial            text,
  cert_issuer            text,
  cert_not_after         timestamptz,
  chain_hash             text,
  clearance_off_until    timestamptz,
  checks                 jsonb not null default '[]'::jsonb,
  last_error             text,
  last_ok_at             timestamptz,
  expiry_alerted         integer,
  created_by             uuid,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (tenant_id, seller_key, environment)
);

create unique index if not exists einvoice_units_current_uniq
  on einvoice_units (tenant_id, seller_key) where is_current;

alter table einvoice_units enable row level security;
-- Service role only: no policy. (The drop covers a database that ran an earlier draft of this file.)
drop policy if exists "einvoice_units: tenant isolation" on einvoice_units;

-- -- 2. Documents (member read, server write) ----------------------------------------------------------------------------
create table if not exists einvoice_documents (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  invoice_id       uuid not null references invoices(id) on delete cascade,
  unit_id          uuid not null references einvoice_units(id),
  environment      text not null check (environment in ('sandbox', 'simulation', 'production')),
  doc_type         text not null check (doc_type in ('standard', 'simplified', 'credit_note', 'debit_note')),
  flow             text not null check (flow in ('clearance', 'reporting')),
  uuid             uuid not null,
  icv              bigint not null check (icv > 0),
  pih              text not null,
  invoice_hash     text not null,
  xml_signed       text not null,
  xml_cleared      text,
  qr               text,
  snapshot         jsonb not null default '{}'::jsonb,
  status           text not null default 'prepared' check (status in ('prepared', 'submitted', 'cleared', 'reported', 'rejected', 'failed')),
  http_status      integer,
  zatca_status     text,
  warnings         jsonb not null default '[]'::jsonb,
  errors           jsonb not null default '[]'::jsonb,
  attempts         integer not null default 0,
  next_attempt_at  timestamptz,
  claimed_at       timestamptz,
  deadline_at      timestamptz,
  deadline_alerted boolean not null default false,
  submitted_at     timestamptz,
  accepted_at      timestamptz,
  superseded_by    uuid references einvoice_documents(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (unit_id, icv),
  unique (tenant_id, uuid)
);

create index if not exists einvoice_documents_invoice_idx on einvoice_documents (tenant_id, invoice_id);
create index if not exists einvoice_documents_queue_idx on einvoice_documents (tenant_id, status, next_attempt_at);
create index if not exists einvoice_documents_unit_icv_idx on einvoice_documents (tenant_id, unit_id, icv);

alter table einvoice_documents enable row level security;
drop policy if exists "einvoice_documents: tenant read" on einvoice_documents;
create policy "einvoice_documents: tenant read" on einvoice_documents for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- -- 3. Columns on existing tables ---------------------------------------------------------------------------------------
alter table invoices
  add column if not exists einvoice_status      text check (einvoice_status in ('prepared', 'submitted', 'cleared', 'reported', 'rejected', 'failed')),
  add column if not exists einvoice_document_id uuid,
  add column if not exists einvoice_env         text check (einvoice_env in ('sandbox', 'simulation', 'production'));

alter table invoice_lines
  add column if not exists vat_exemption_code text;

create index if not exists invoices_einvoice_status_idx
  on invoices (tenant_id, einvoice_status) where einvoice_status is not null;

-- -- 4. Chain functions --------------------------------------------------------------------------------------------------
-- p_doc keys: uuid, icv, pih, invoice_hash, xml_signed, qr, snapshot, doc_type, flow, deadline_at.
create or replace function einvoice_append_document(p_tenant uuid, p_unit uuid, p_invoice uuid, p_expected_last_seq bigint, p_doc jsonb)
returns jsonb
language plpgsql
as $fn$
declare
  v_inv       record;
  v_cur       record;
  v_unit      record;
  v_last      bigint;
  v_icv       bigint;
  v_id        uuid;
  v_first     constant text := 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';
begin
  select id, einvoice_document_id into v_inv
    from invoices where id = p_invoice and tenant_id = p_tenant for update;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;

  -- Idempotent: a live document of this invoice is returned and nothing is taken.
  if v_inv.einvoice_document_id is not null then
    select id, icv, status into v_cur from einvoice_documents
      where id = v_inv.einvoice_document_id and tenant_id = p_tenant;
    if found and v_cur.status <> 'rejected' then
      return jsonb_build_object('id', v_cur.id, 'icv', v_cur.icv, 'existing', true);
    end if;
  end if;

  select id, seller_key, environment, chain_hash into v_unit
    from einvoice_units where id = p_unit and tenant_id = p_tenant for update;
  if not found then
    raise exception 'unit not found' using errcode = 'P0002';
  end if;

  insert into einvoice_counters (tenant_id, seller_key, last_seq)
    values (p_tenant, v_unit.seller_key, 0)
    on conflict (tenant_id, seller_key) do nothing;
  select last_seq into v_last from einvoice_counters
    where tenant_id = p_tenant and seller_key = v_unit.seller_key for update;

  v_icv := v_last + 1;
  if v_last <> p_expected_last_seq
     or (p_doc ->> 'icv')::bigint <> v_icv
     or (p_doc ->> 'pih') <> coalesce(v_unit.chain_hash, v_first) then
    raise exception 'chain head moved' using errcode = '40001';
  end if;

  perform set_config('bpm.einvoice_writer', 'on', true);

  update einvoice_counters set last_seq = v_icv, updated_at = now()
    where tenant_id = p_tenant and seller_key = v_unit.seller_key;

  insert into einvoice_documents (tenant_id, invoice_id, unit_id, environment, doc_type, flow, uuid, icv, pih, invoice_hash,
                                  xml_signed, qr, snapshot, status, deadline_at, next_attempt_at)
    values (p_tenant, p_invoice, p_unit, v_unit.environment, p_doc ->> 'doc_type', p_doc ->> 'flow', (p_doc ->> 'uuid')::uuid, v_icv,
            p_doc ->> 'pih', p_doc ->> 'invoice_hash', p_doc ->> 'xml_signed', p_doc ->> 'qr', coalesce(p_doc -> 'snapshot', '{}'::jsonb),
            'prepared', nullif(p_doc ->> 'deadline_at', '')::timestamptz, now())
    returning id into v_id;

  if v_inv.einvoice_document_id is not null then
    update einvoice_documents set superseded_by = v_id, updated_at = now()
      where id = v_inv.einvoice_document_id and tenant_id = p_tenant;
  end if;

  update einvoice_units set chain_hash = p_doc ->> 'invoice_hash', updated_at = now()
    where id = p_unit and tenant_id = p_tenant;

  update invoices set
      einvoice_seq = v_icv,
      einvoice_unit = v_unit.seller_key,
      einvoice_uuid = (p_doc ->> 'uuid')::uuid,
      einvoice_status = 'prepared',
      einvoice_document_id = v_id,
      einvoice_env = v_unit.environment
    where id = p_invoice and tenant_id = p_tenant;

  perform set_config('bpm.einvoice_writer', '', true);
  return jsonb_build_object('id', v_id, 'icv', v_icv, 'existing', false);
end;
$fn$;

-- p_fields keys (all optional): http_status, zatca_status, warnings, errors, xml_cleared, qr, attempts, next_attempt_at,
-- submitted_at, accepted_at.
create or replace function einvoice_set_status(p_tenant uuid, p_document uuid, p_status text, p_fields jsonb)
returns void
language plpgsql
as $fn$
declare
  v_invoice uuid;
begin
  if p_status not in ('prepared', 'submitted', 'cleared', 'reported', 'rejected', 'failed') then
    raise exception 'bad status %', p_status using errcode = '22023';
  end if;
  perform set_config('bpm.einvoice_writer', 'on', true);
  update einvoice_documents set
      status          = p_status,
      http_status     = coalesce((p_fields ->> 'http_status')::integer, http_status),
      zatca_status    = coalesce(p_fields ->> 'zatca_status', zatca_status),
      warnings        = coalesce(p_fields -> 'warnings', warnings),
      errors          = coalesce(p_fields -> 'errors', errors),
      xml_cleared     = coalesce(p_fields ->> 'xml_cleared', xml_cleared),
      qr              = coalesce(p_fields ->> 'qr', qr),
      attempts        = coalesce((p_fields ->> 'attempts')::integer, attempts),
      next_attempt_at = case when p_fields ? 'next_attempt_at' then nullif(p_fields ->> 'next_attempt_at', '')::timestamptz else next_attempt_at end,
      submitted_at    = coalesce((p_fields ->> 'submitted_at')::timestamptz, submitted_at),
      accepted_at     = coalesce((p_fields ->> 'accepted_at')::timestamptz, accepted_at),
      claimed_at      = null,
      updated_at      = now()
    where id = p_document and tenant_id = p_tenant
    returning invoice_id into v_invoice;
  if v_invoice is null then
    raise exception 'document not found' using errcode = 'P0002';
  end if;
  update invoices set einvoice_status = p_status
    where id = v_invoice and tenant_id = p_tenant and einvoice_document_id = p_document;
  perform set_config('bpm.einvoice_writer', '', true);
end;
$fn$;

create or replace function einvoice_release_test_documents(p_tenant uuid, p_unit uuid)
returns integer
language plpgsql
as $fn$
declare
  v_env text;
  v_n   integer;
begin
  select environment into v_env from einvoice_units where id = p_unit and tenant_id = p_tenant;
  if not found then
    raise exception 'unit not found' using errcode = 'P0002';
  end if;
  if v_env = 'production' then
    raise exception 'Production documents are never released' using errcode = '42501';
  end if;
  perform set_config('bpm.einvoice_writer', 'on', true);
  update invoices set einvoice_status = null, einvoice_document_id = null, einvoice_env = null
    where tenant_id = p_tenant
      and einvoice_document_id in (select id from einvoice_documents where unit_id = p_unit and tenant_id = p_tenant);
  get diagnostics v_n = row_count;
  perform set_config('bpm.einvoice_writer', '', true);
  return v_n;
end;
$fn$;

revoke all on function einvoice_append_document(uuid, uuid, uuid, bigint, jsonb) from public;
revoke all on function einvoice_append_document(uuid, uuid, uuid, bigint, jsonb) from anon, authenticated;
grant execute on function einvoice_append_document(uuid, uuid, uuid, bigint, jsonb) to service_role;
revoke all on function einvoice_set_status(uuid, uuid, text, jsonb) from public;
revoke all on function einvoice_set_status(uuid, uuid, text, jsonb) from anon, authenticated;
grant execute on function einvoice_set_status(uuid, uuid, text, jsonb) to service_role;
revoke all on function einvoice_release_test_documents(uuid, uuid) from public;
revoke all on function einvoice_release_test_documents(uuid, uuid) from anon, authenticated;
grant execute on function einvoice_release_test_documents(uuid, uuid) to service_role;

-- -- 5. Locking ----------------------------------------------------------------------------------------------------------
-- 0219's guard, extended. The writer flag is transaction-local and set only inside the three functions above, which run
-- as their own PostgREST transaction; a member cannot combine set_config with a write in one request.
create or replace function invoices_einvoice_guard()
returns trigger
language plpgsql
as $fn$
declare
  v_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    'service_role'
  );
  v_writer boolean := coalesce(current_setting('bpm.einvoice_writer', true), '') = 'on';
  v_content text[] := array['account_id', 'entity_id', 'ref', 'total', 'discount_type', 'discount_pct', 'discount_fixed',
                            'issued_at', 'supply_date', 'due_date', 'einvoice_doc_type', 'original_invoice_id', 'credit_reason',
                            'einvoice_uuid', 'einvoice_seq', 'einvoice_unit', 'einvoice_status', 'einvoice_document_id', 'einvoice_env'];
  v_key text;
begin
  if tg_op = 'INSERT' then
    if v_role <> 'service_role' and (new.einvoice_seq is not null or new.einvoice_unit is not null) then
      raise exception 'The e-invoice counter is allocated by the server only' using errcode = '42501';
    end if;
    if not v_writer and (new.einvoice_status is not null or new.einvoice_document_id is not null) then
      raise exception 'The ZATCA status is set by the server only' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_writer then
    return new;
  end if;
  if old.einvoice_status in ('prepared', 'submitted', 'cleared', 'reported', 'failed') then
    foreach v_key in array v_content loop
      if (to_jsonb(new) -> v_key) is distinct from (to_jsonb(old) -> v_key) then
        raise exception 'This invoice was sent to ZATCA and cannot be changed' using errcode = '42501';
      end if;
    end loop;
  end if;
  if new.einvoice_status is distinct from old.einvoice_status
     or new.einvoice_document_id is distinct from old.einvoice_document_id
     or new.einvoice_env is distinct from old.einvoice_env then
    raise exception 'The ZATCA status is set by the server only' using errcode = '42501';
  end if;
  if old.einvoice_uuid is not null and new.einvoice_uuid is distinct from old.einvoice_uuid then
    raise exception 'The e-invoice UUID cannot be changed once it is set' using errcode = '42501';
  end if;
  if old.einvoice_seq is not null
     and (new.einvoice_seq is distinct from old.einvoice_seq or new.einvoice_unit is distinct from old.einvoice_unit) then
    raise exception 'The e-invoice counter number cannot be changed once it is set' using errcode = '42501';
  end if;
  if v_role <> 'service_role' and old.einvoice_seq is null and new.einvoice_seq is not null then
    raise exception 'The e-invoice counter is allocated by the server only' using errcode = '42501';
  end if;
  return new;
end;
$fn$;

drop trigger if exists invoices_einvoice_guard on invoices;
create trigger invoices_einvoice_guard
  before insert or update on invoices
  for each row execute function invoices_einvoice_guard();

-- A document sent to ZATCA keeps its invoice. The tenant check lets a whole workspace be deleted (the cascade from tenants
-- runs after the tenant row is gone).
create or replace function invoices_einvoice_delete_guard()
returns trigger
language plpgsql
as $fn$
begin
  if old.einvoice_status is not null
     and coalesce(current_setting('bpm.einvoice_writer', true), '') <> 'on'
     and exists (select 1 from tenants where id = old.tenant_id) then
    raise exception 'This invoice was sent to ZATCA and cannot be deleted' using errcode = '42501';
  end if;
  return old;
end;
$fn$;

drop trigger if exists invoices_einvoice_delete_guard on invoices;
create trigger invoices_einvoice_delete_guard
  before delete on invoices
  for each row execute function invoices_einvoice_delete_guard();

create or replace function invoice_lines_einvoice_guard()
returns trigger
language plpgsql
as $fn$
declare
  v_invoice uuid := case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
  v_status  text;
begin
  if coalesce(current_setting('bpm.einvoice_writer', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select einvoice_status into v_status from invoices where id = v_invoice;
  if v_status in ('prepared', 'submitted', 'cleared', 'reported', 'failed') then
    raise exception 'This invoice was sent to ZATCA; its lines cannot be changed' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.invoice_id is distinct from new.invoice_id then
    select einvoice_status into v_status from invoices where id = old.invoice_id;
    if v_status in ('prepared', 'submitted', 'cleared', 'reported', 'failed') then
      raise exception 'This invoice was sent to ZATCA; its lines cannot be changed' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$fn$;

drop trigger if exists invoice_lines_einvoice_guard on invoice_lines;
create trigger invoice_lines_einvoice_guard
  before insert or update or delete on invoice_lines
  for each row execute function invoice_lines_einvoice_guard();
