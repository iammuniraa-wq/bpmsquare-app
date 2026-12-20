-- 0285_migration_files_bucket.sql
-- Migration cockpit: the private bucket that holds a large file (a requirements document over 4.4 MB) between the browser and the server read.
-- The browser uploads straight to it through a signed upload URL the server made for one path; the server reads the file back, takes what it needs
-- and removes it. First path segment is the tenant id, second the project id (src/migration/host/server.ts checks both before any read or remove).
-- No storage policy is created: anon and authenticated get nothing, the application uses the service role. Same pattern as 0223 (tender-boq-files).
-- Idempotent; run by hand, once per database. Until it runs, a file over 4.4 MB says that large files cannot be sent yet; smaller files are not affected.

insert into storage.buckets (id, name, public, file_size_limit)
values ('migration-files', 'migration-files', false, 26214400)
on conflict (id) do nothing;
