-- Migration: switches the `data_migration` flag on for the demo workspace only.
-- Run AFTER supabase/migrations/0281_data_migration.sql. Idempotent. Touches only the tenant where is_demo = true AND slug = 'demo';
-- never a client. No sample data: a migration project is made on the screen.

update tenants
   set features = coalesce(features, '{}'::jsonb) || '{"data_migration": true}'::jsonb
 where is_demo = true
   and slug = 'demo'
   and coalesce((features ->> 'data_migration')::boolean, false) = false;
