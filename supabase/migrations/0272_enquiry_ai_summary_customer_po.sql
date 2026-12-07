-- 0272: AI summary of an enquiry email, and the customer's purchase order on a deal.
--
-- 1. inbound_emails.ai_summary / ai_summary_at: the structured AI summary of one email, cached so it is made once and
--    billed once. The JSON is encrypted by the application exactly like body_text. ai_summary_at is also the claim stamp
--    that stops two simultaneous opens from both paying for it. No policy is added: the table keeps its deny-by-default
--    stance (src/lib/inbox/inboxRls.test.ts).
-- 2. customer_pos: one row per customer purchase order recorded against a deal (and, when it was recorded from a quote,
--    that quote). Recording one marks the deal awarded through the existing won flow; the file, when there is one, sits in
--    the private inbox-attachments bucket under this workspace's folder.
--
-- RLS: members may READ their workspace's POs; every write goes through the application on the service-role client (the
-- award it triggers must not be forgeable by a member through PostgREST). The same stance as the WFM tables.
--
-- Idempotent: safe to run twice. Run on dev and production by hand (nothing auto-applies it).

alter table inbound_emails add column if not exists ai_summary text;
alter table inbound_emails add column if not exists ai_summary_at timestamptz;

create table if not exists customer_pos (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  opportunity_id    uuid not null references opportunities(id) on delete cascade,
  standard_quote_id uuid references standard_quotes(id) on delete set null,
  po_number         text not null,
  po_date           date,
  po_value          numeric(16,2),
  currency          text,
  note              text,
  file_name         text,
  storage_path      text,
  mime_type         text,
  size_bytes        bigint,
  source_email_id   uuid,                      -- no foreign key: the PO must outlive the email's stub
  created_by        uuid,
  created_at        timestamptz not null default now()
);

create index if not exists customer_pos_deal_idx on customer_pos (tenant_id, opportunity_id, created_at desc);

alter table customer_pos enable row level security;

drop policy if exists "customer_pos: tenant read" on customer_pos;
create policy "customer_pos: tenant read" on customer_pos for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
-- No insert, update or delete policy, on purpose (see the header).
