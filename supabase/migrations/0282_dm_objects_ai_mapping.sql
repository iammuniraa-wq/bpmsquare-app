-- Migration app: the new system's field list, the AI mapping proposal and the load rule, per object of a migration.
-- dm_objects keeps RLS on with no policy (service role only), as 0281 set it. Safe to run more than once.

alter table dm_objects add column if not exists model jsonb;
alter table dm_objects add column if not exists proposal jsonb;
alter table dm_objects add column if not exists keep jsonb;

notify pgrst, 'reload schema';
