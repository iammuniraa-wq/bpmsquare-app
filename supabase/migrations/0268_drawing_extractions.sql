-- 0268: CAD extraction store (docs/design/pcbs-cad-extraction.md, section 5; slices 0 and 1). Needs 0255 (the drawing register). Idempotent;
-- safe to run twice. Hand-applied by the owner.
--
--   drawing_extractions    one row per (revision, reader): the result of reading the revision's CAD file. Carries the file's SHA-256 so the same
--                          file gives the same result (a second read of an unchanged file writes nothing), the reader and its version, the
--                          status (read, partial, unsupported, unreadable), the coverage (entities found by type, read, counted only, not
--                          read with the reason) and what the file said about itself (version, units, extents).
--   drawing_extract_items  the rows of an extraction: one value each, with the group it belongs to, its source (handle, layer, layout, bbox)
--                          and a confidence with its reason. `search` is a lower-case copy of key, value, layer and handle for the screen's
--                          search box. Column `item_group` (the design calls it `group`, a reserved word).
--
-- NOT in this migration, by design (later slices): `erp_send_plan` (the per-field ticks of the Send tab, slice 4) and the `evidence` and
-- `checks` columns on drawing_revision_elements (slice 3). Nothing here changes an existing table.
--
-- RLS (MULTI_TENANT_GUARDRAILS.md, the 0078 and 0255 lessons): tenant SELECT only. An extraction steers what is later sent to the ERP, so a
-- member must not write it through PostgREST with their own session; every write is a service-role API route that has already checked the
-- tenant, the revision and the file. src/lib/rlsPolicies.test.ts and src/lib/cad/migration.test.ts hold this to that.
--
-- Until this runs the app works as before: the Extraction tab answers "Extraction not available yet" (42P01 / PGRST205 are read, never a crash).

do $$
begin
  if to_regclass('public.drawing_revisions') is null then
    raise exception 'Run 0255 (the drawing register) first, then run this again.';
  end if;
end $$;

create table if not exists drawing_extractions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  drawing_id      uuid not null references drawings(id) on delete cascade,
  revision_id     uuid not null references drawing_revisions(id) on delete cascade,
  reader          text not null default 'dxf' check (reader in ('dxf', 'ifc', 'aps', 'pdf_ai', 'schedule')),
  reader_version  text not null check (char_length(reader_version) <= 40),
  status          text not null check (status in ('read', 'partial', 'unsupported', 'unreadable')),
  file_name       text check (file_name is null or char_length(file_name) <= 200),
  file_kind       text check (file_kind is null or char_length(file_kind) <= 20),
  file_size       bigint check (file_size is null or file_size >= 0),
  file_hash       text check (file_hash is null or file_hash ~ '^[0-9a-f]{64}$'),
  message         text check (message is null or char_length(message) <= 1000),
  header          jsonb not null default '{}'::jsonb,
  coverage        jsonb not null default '{}'::jsonb,
  warnings        jsonb not null default '[]'::jsonb,
  item_count      int not null default 0 check (item_count >= 0),
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- One extraction per revision and reader: a re-read replaces it.
create unique index if not exists drawing_extractions_revision_reader_uniq on drawing_extractions (revision_id, reader);
create index if not exists drawing_extractions_tenant_revision_idx on drawing_extractions (tenant_id, revision_id);
alter table drawing_extractions enable row level security;
drop policy if exists "drawing_extractions: tenant read" on drawing_extractions;
create policy "drawing_extractions: tenant read" on drawing_extractions for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

create table if not exists drawing_extract_items (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete cascade,
  extraction_id      uuid not null references drawing_extractions(id) on delete cascade,
  seq                int not null check (seq >= 0),
  item_group         text not null check (item_group in ('sheet', 'title', 'layer', 'block', 'attribute', 'text', 'dimension', 'table', 'xref', 'geometry', 'model_object', 'not_read')),
  key                text not null check (char_length(key) <= 200),
  text_value         text not null default '' check (char_length(text_value) <= 1000),
  value              jsonb not null default '{}'::jsonb,
  source             jsonb not null default '{}'::jsonb,
  confidence         text not null check (confidence in ('high', 'medium', 'low')),
  confidence_reason  text not null default '' check (char_length(confidence_reason) <= 400),
  search             text not null default ''
);
create index if not exists drawing_extract_items_extraction_group_idx on drawing_extract_items (extraction_id, item_group, seq);
create index if not exists drawing_extract_items_tenant_extraction_idx on drawing_extract_items (tenant_id, extraction_id);
alter table drawing_extract_items enable row level security;
drop policy if exists "drawing_extract_items: tenant read" on drawing_extract_items;
create policy "drawing_extract_items: tenant read" on drawing_extract_items for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
