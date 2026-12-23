-- 0293: an NCR's cost is for admins and approvers only.
--
-- 0291 gave every member SELECT on quality_ncrs, so a member could read cost_amount / cost_note through PostgREST with
-- their own session, although the app shows them only to admins and approvers. Every quality route reads and writes this
-- table with the service role, so the policy is withdrawn: RLS stays on, nobody but the service role reads the table.
-- Safe to run more than once.

drop policy if exists "quality_ncrs: tenant read" on quality_ncrs;
