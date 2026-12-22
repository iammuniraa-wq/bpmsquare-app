-- 0290: purchase order print: the commercial fields a printed PO needs, plus where a PO came from (ERP read-only copies).
-- Needs purchase_orders / purchase_order_lines / suppliers (0000, 0130). Columns only, no new table.
--
--   purchase_orders.delivery_terms / payment_terms   printed in the strip under the vendor block
--   purchase_orders.delivery_period   free text ("Month of August 2026"); the print falls back to expected_date
--   purchase_orders.discount / other_charges   order-level amounts in the totals box
--   purchase_orders.tax_amount        null = worked out from the workspace VAT setting
--   purchase_orders.currency          ISO code; null = the workspace currency
--   purchase_orders.buyer_id          the workspace user who is the procurement person; checked against tenant_users by the routes
--   purchase_orders.entity_id         the legal entity (tenants.config.entities[].id) that orders; checked against the config by the routes
--   purchase_orders.remarks           printed in the remarks box (notes stays internal)
--   purchase_orders.source            'app' or 'd365'; a d365 order is a read-only copy of the ERP's
--   purchase_orders.erp_id / erp_synced_at   the ERP's order number and when it was last read
--   purchase_order_lines.item_code / discount
--   suppliers.address                 the vendor address on the print
--
-- email_log.kind gains 'purchase_order' (widened in place, so a kind another migration added is never dropped).
-- No RLS change: the three tables keep their existing tenant-isolation policies; no table and no policy is added.
--
-- Idempotent; safe to run twice. Hand-applied by the owner: until it runs, the PDF prints without these fields, the forms
-- hide them, a PO email is sent but not listed under Outbound emails, and the ERP purchase order read is not possible
-- (42703 / PGRST204 are read as "not there yet"). Nothing else changes.

alter table purchase_orders add column if not exists delivery_terms text check (delivery_terms is null or char_length(delivery_terms) <= 200);
alter table purchase_orders add column if not exists payment_terms text check (payment_terms is null or char_length(payment_terms) <= 200);
alter table purchase_orders add column if not exists delivery_period text check (delivery_period is null or char_length(delivery_period) <= 100);
alter table purchase_orders add column if not exists discount numeric(12,2);
alter table purchase_orders add column if not exists other_charges numeric(12,2);
alter table purchase_orders add column if not exists tax_amount numeric(12,2);
alter table purchase_orders add column if not exists currency text check (currency is null or char_length(currency) <= 3);
alter table purchase_orders add column if not exists buyer_id uuid;
alter table purchase_orders add column if not exists entity_id text check (entity_id is null or char_length(entity_id) <= 64);
alter table purchase_orders add column if not exists remarks text check (remarks is null or char_length(remarks) <= 2000);
alter table purchase_orders add column if not exists source text default 'app' check (source is null or source in ('app', 'd365'));
alter table purchase_orders add column if not exists erp_id text check (erp_id is null or char_length(erp_id) <= 60);
alter table purchase_orders add column if not exists erp_synced_at timestamptz;

create unique index if not exists purchase_orders_tenant_erp on purchase_orders (tenant_id, erp_id) where erp_id is not null;

alter table purchase_order_lines add column if not exists item_code text check (item_code is null or char_length(item_code) <= 100);
alter table purchase_order_lines add column if not exists discount numeric(12,2);

alter table suppliers add column if not exists address text check (address is null or char_length(address) <= 500);

do $$
declare
  def text;
  widened text;
begin
  if to_regclass('public.email_log') is null then
    return;
  end if;
  select pg_get_constraintdef(oid) into def
    from pg_constraint where conrelid = 'public.email_log'::regclass and conname = 'email_log_kind_check';
  if def is null or position('''purchase_order''' in def) > 0 then
    return;
  end if;
  widened := regexp_replace(def, '\]\)', ', ''purchase_order''::text])');
  if widened = def then
    raise notice 'email_log_kind_check has an unexpected shape; add ''purchase_order'' to it by hand';
    return;
  end if;
  execute 'alter table email_log drop constraint email_log_kind_check';
  execute 'alter table email_log add constraint email_log_kind_check ' || widened;
end $$;
