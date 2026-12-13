-- 0278: the sales asks from the PCBS call (2026-12-13), for every workspace with deals.
-- 1. A logged call can say it changed the quote. Calls themselves (deal_activities, 0225) now work on every deal, not only tenders.
-- 2. Send to estimation: who estimates the deal, by when, the note, who asked and when, and when the estimate came back.
--    Kept on the deal itself: one open request per deal, cleared or answered in place. Written only by the app (service role).
-- 3. An internal cost per line on deals and standard quotes, so each line (transport included) carries its own margin.
--    Never printed, never in an export to the customer, never in the v1 API.
-- 4. Three "we declined" reasons. Deals keep loss_reason as free text checked in code; quotes have a check, widened here.
-- RLS: no new table. Every column lands on a table whose tenant policy already covers it.
-- Until this runs: calls save without the tick, the estimation button answers "needs a database update", and the cost column stays hidden.

alter table deal_activities add column if not exists changes_quote boolean not null default false;

alter table opportunities add column if not exists estimation_assignee     uuid;
alter table opportunities add column if not exists estimation_due          date;
alter table opportunities add column if not exists estimation_note         text check (estimation_note is null or char_length(estimation_note) <= 1000);
alter table opportunities add column if not exists estimation_requested_by uuid;
alter table opportunities add column if not exists estimation_requested_at timestamptz;
alter table opportunities add column if not exists estimation_ready_at     timestamptz;
create index if not exists opportunities_estimation_open on opportunities (tenant_id, estimation_assignee)
  where estimation_requested_at is not null and estimation_ready_at is null;

alter table opportunity_lines    add column if not exists unit_cost numeric(14,4) check (unit_cost is null or unit_cost >= 0);
alter table standard_quote_lines add column if not exists unit_cost numeric(14,4) check (unit_cost is null or unit_cost >= 0);

alter table quotes drop constraint if exists quotes_loss_reason_check;
alter table quotes add constraint quotes_loss_reason_check
  check (loss_reason is null or loss_reason in ('price','silent','competitor','budget','timing','transport','capacity','scope','other'));
