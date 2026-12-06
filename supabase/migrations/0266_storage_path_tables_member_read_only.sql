-- 0266_storage_path_tables_member_read_only.sql
--
-- Tenant isolation, 2026-12-05 (bpmsquarecore.md section 0, rule 3: a table holding a storage path has no member
-- write policy).
--
-- standard_quote_attachments (0119), sales_order_attachments (0212) and case_photos (0000) carried the generic
-- "tenant isolation" policy FOR ALL, so any member could write the stored path through PostgREST with their own
-- session. The server then downloads, signs or removes that object with the service role, which ignores storage
-- policies: a hand-written path could reach another workspace's file. The routes now check every path
-- (src/lib/storagePath.ts); this closes the write itself. Members keep SELECT; every write is a server route.
--
-- company-assets (0038) also let any member upload and delete objects in the workspace's folder directly. The app only
-- writes that bucket from the server (admin-only or newsletter-editor routes), so those two policies go as well, and
-- so does any hand-made write policy on the public case-photos bucket.
--
-- The app works the same before and after this migration. Idempotent; runs only where the table exists.

do $$ declare p record; begin
  if to_regclass('public.standard_quote_attachments') is null then
    return;
  end if;
  execute 'alter table standard_quote_attachments enable row level security';
  execute 'drop policy if exists "standard_quote_attachments: tenant isolation" on standard_quote_attachments';
  execute 'drop policy if exists "standard_quote_attachments: tenant read" on standard_quote_attachments';
  -- Any other write policy, however it was made (dashboard included).
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'standard_quote_attachments' and cmd <> 'SELECT' loop
    execute format('drop policy if exists %I on standard_quote_attachments', p.policyname);
  end loop;
  execute $p$create policy "standard_quote_attachments: tenant read" on standard_quote_attachments for select
    using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()))$p$;
end $$;

do $$ declare p record; begin
  if to_regclass('public.sales_order_attachments') is null then
    return;
  end if;
  execute 'alter table sales_order_attachments enable row level security';
  execute 'drop policy if exists "sales_order_attachments: tenant isolation" on sales_order_attachments';
  execute 'drop policy if exists "sales_order_attachments: tenant read" on sales_order_attachments';
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'sales_order_attachments' and cmd <> 'SELECT' loop
    execute format('drop policy if exists %I on sales_order_attachments', p.policyname);
  end loop;
  execute $p$create policy "sales_order_attachments: tenant read" on sales_order_attachments for select
    using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()))$p$;
end $$;

do $$ declare p record; begin
  if to_regclass('public.case_photos') is null then
    return;
  end if;
  execute 'alter table case_photos enable row level security';
  execute 'drop policy if exists "case_photos: tenant isolation" on case_photos';
  execute 'drop policy if exists "case_photos: tenant read" on case_photos';
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'case_photos' and cmd <> 'SELECT' loop
    execute format('drop policy if exists %I on case_photos', p.policyname);
  end loop;
  execute $p$create policy "case_photos: tenant read" on case_photos for select
    using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()))$p$;
end $$;

do $$ declare p record; begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  execute 'drop policy if exists "tenant users can upload company assets" on storage.objects';
  execute 'drop policy if exists "tenant users can delete company assets" on storage.objects';
  for p in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd <> 'SELECT'
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%case-photos%' loop
    execute format('drop policy if exists %I on storage.objects', p.policyname);
  end loop;
end $$;

-- Check afterwards (read only). Expect no row for the three tables, and no storage policy that lets a member write
-- without naming its bucket:
--   select schemaname, tablename, policyname, cmd, qual, with_check from pg_policies
--    where (tablename in ('standard_quote_attachments', 'sales_order_attachments', 'case_photos') and cmd <> 'SELECT')
--       or (schemaname = 'storage' and tablename = 'objects' and cmd <> 'SELECT');
