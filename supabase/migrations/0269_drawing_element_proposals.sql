-- 0269: the proposal of a product read from its shop-drawing sheets (docs/design/pcbs-cad-extraction.md, section 5; slice 3). Needs 0256 (the
-- drawing elements). Idempotent; safe to run twice. Hand-applied by the owner.
--
--   drawing_revision_elements   gains three columns, all written only by the service role (the member policy of 0256 stays SELECT only, and the
--                               trigger of 0256 still freezes every row of a revision that left draft):
--     evidence  jsonb  where each value of the element was read: { field: { page, quote, region, origin } }, origin text | ai | user
--     checks    jsonb  the checks of the proposal: [{ id, label, status pass|warn|fail|open, detail }]
--     proposal  jsonb  the proposed product: its sources (main sheet, extra sheets, rebar drawing), the proposed bill of materials lines with
--                      their item codes, source, confidence and status, the edits a person made, and whether it was accepted
--
-- Nothing is sent to the ERP from here. The columns are internal: the released_drawing_elements view of 0256/0267 is NOT changed, so the
-- proposal never reaches a reader of released elements.
--
-- Until this runs the Review view of the Extraction tab answers "not available yet" (42703 is read, never a crash) and everything else works.

do $$
begin
  if to_regclass('public.drawing_revision_elements') is null then
    raise exception 'Run 0256 (drawing elements) first, then run this again.';
  end if;
end $$;

alter table drawing_revision_elements add column if not exists evidence jsonb not null default '{}'::jsonb;
alter table drawing_revision_elements add column if not exists checks   jsonb not null default '[]'::jsonb;
alter table drawing_revision_elements add column if not exists proposal jsonb;

-- The short table of the Review view reads the proposals of a project's register: elements that carry one.
create index if not exists drawing_elements_proposal_idx on drawing_revision_elements (tenant_id, drawing_id) where proposal is not null;
