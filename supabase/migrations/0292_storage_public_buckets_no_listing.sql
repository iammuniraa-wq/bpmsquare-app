-- 0292: public buckets serve files by URL, but must not be listable.
--
-- "public can read company assets" (0000) and "logos: public read" (0038) granted SELECT on storage.objects to everyone,
-- so anyone with the public anon key could call the Storage list endpoint and walk every workspace's folder (tenant ids,
-- logos, certificates, newsletter images). A public bucket's /object/public/... URLs do not go through these policies,
-- and every upload and delete in the app uses the service role, so nothing in the product needs them.
-- Safe to run more than once.

drop policy if exists "public can read company assets" on storage.objects;
drop policy if exists "logos: public read" on storage.objects;
