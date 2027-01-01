-- 0302_logistics_files.sql -- Logistics L4 (docs/design/logistics.md section 3.7). Run after 0301.
-- Photos, signatures and attachments of deliveries, receipts and counts. Members read the rows; writes and the file bytes
-- go through the API with the service role: the bucket is private and has no storage policy. Safe to run more than once.

create table if not exists logistics_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  object_type text not null check (object_type in ('delivery','goods_receipt','stock_count')),
  object_id uuid not null,
  kind text not null check (kind in ('pod_photo','pod_signature','damage_photo','attachment')),
  storage_path text not null,
  file_name text,
  mime text not null check (mime in ('image/png','image/jpeg','image/webp','application/pdf')),
  size_bytes int not null,
  created_by uuid
);
create index if not exists logistics_files_object on logistics_files (tenant_id, object_type, object_id);
alter table logistics_files enable row level security;
drop policy if exists "logistics_files: tenant read" on logistics_files;
create policy "logistics_files: tenant read" on logistics_files for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit)
values ('logistics-files', 'logistics-files', false, 8388608)
on conflict (id) do nothing;
