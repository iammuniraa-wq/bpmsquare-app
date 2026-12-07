-- 0274: automatic reading of a drawing sheet when its file is attached (docs: PCBS drawing auto-read, 2026-12-07). Needs 0255 (the drawing
-- register) and 0269 (the product proposals). Idempotent; safe to run twice. Hand-applied by the owner on both databases.
--
--   drawing_auto_reads   one row per revision: the state of the background read that follows an upload. `read_key` is the file's
--                        fingerprint plus the reader and its version, so the same file read by the same reader version is never read twice.
--                        status: reading, read (with the number of lines to review), failed (with the reason), skipped (a sheet that is read
--                        together with its main drawing).
--
-- RLS (the 0078 / 0199 lesson): tenant SELECT only. The row says what the server did with a file; a member must not write it through
-- PostgREST. Only service-role API routes write it, after checking the tenant, the drawing and the revision.
--
-- Until this runs the app works as before: nothing is read in the background, and a person reads the sheet from Extraction > Review.

do $$
begin
  if to_regclass('public.drawing_revisions') is null then
    raise exception 'Run 0255 (the drawing register) first, then run this again.';
  end if;
end $$;

create table if not exists drawing_auto_reads (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  drawing_id   uuid not null references drawings(id) on delete cascade,
  revision_id  uuid not null references drawing_revisions(id) on delete cascade,
  read_key     text not null check (char_length(read_key) <= 200),
  status       text not null check (status in ('reading', 'read', 'failed', 'skipped')),
  line_count   int check (line_count is null or line_count >= 0),
  message      text check (message is null or char_length(message) <= 400),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  updated_at   timestamptz not null default now()
);
create unique index if not exists drawing_auto_reads_revision_uniq on drawing_auto_reads (revision_id);
create index if not exists drawing_auto_reads_tenant_idx on drawing_auto_reads (tenant_id, drawing_id);

alter table drawing_auto_reads enable row level security;
drop policy if exists "drawing_auto_reads: tenant read" on drawing_auto_reads;
create policy "drawing_auto_reads: tenant read" on drawing_auto_reads for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));
