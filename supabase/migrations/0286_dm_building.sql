-- 0286_dm_building.sql
-- Migration cockpit, the building (docs/design/migration-2050.md): what a card decision carries beyond its option, "ask me later",
-- and what was read from D365 for an item (the source company's records, and what each target company already holds).
-- No new table. dm_module_answers and dm_module_steps keep RLS on with NO policy and no grant to anon or authenticated (0284):
-- service role only, every query names tenant_id and project_id. Idempotent. Run by hand, once per database, after 0284 and 0285.
-- Until it runs the building shows "A database update is needed (0286)" and the old view keeps working.

alter table dm_module_answers add column if not exists detail   jsonb;
alter table dm_module_answers add column if not exists later_at timestamptz;

-- sealed by the server: the rows can hold names and tax numbers
alter table dm_module_steps add column if not exists source_sealed text;
alter table dm_module_steps add column if not exists source_at     timestamptz;
alter table dm_module_steps add column if not exists source_count  integer;
alter table dm_module_steps add column if not exists there_sealed  text;
alter table dm_module_steps add column if not exists there_at      timestamptz;

notify pgrst, 'reload schema';
