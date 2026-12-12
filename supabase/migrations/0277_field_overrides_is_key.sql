-- 0277: a workspace's own choice of key fields (UI kit wave 1, 2026-12-12).
-- Each object has a default set of key fields in code (fieldRegistry keyField); an admin changes it per field in
-- Adapt fields. A null leaves the code default, true/false overrides it. RLS is unchanged (0030's tenant policy covers
-- the new column). Until this runs the Adapt toggle answers "pending" and every form uses the code default.
alter table field_overrides add column if not exists is_key boolean;
