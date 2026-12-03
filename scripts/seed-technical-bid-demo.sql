-- Demo data for the TECHNICAL BID of a tender, DEMO tenants only (is_demo = true).
-- Run AFTER supabase/migrations/0264_technical_bid.sql (scripts/run-bundle-59-technical-bid-2026-12-03.sql).
-- Idempotent: safe to run twice. Nothing is deleted.
--
-- What it does, per demo tenant:
--   1. turns the technical_bid module on (tenants.features.technical_bid = true). It needs gcc_tender to be on to show;
--   2. on ONE existing open tender (the one closing soonest), adds the kind of bid, requirements, schedule rows and internal review
--      entries. A workspace with no open tender gets only the module; a workspace that already has a technical bid is left alone.
-- Everything is illustrative. No documents are added: a file needs bytes in storage.

do $seed$
declare
  t uuid;
  deal uuid;
begin
  if to_regclass('public.tender_bid_setup') is null then
    raise exception 'Run supabase/migrations/0264_technical_bid.sql first.';
  end if;

  for t in select id from tenants where is_demo = true loop
    update tenants set features = coalesce(features, '{}'::jsonb) || '{"technical_bid": true}'::jsonb where id = t;

    continue when exists (select 1 from tender_bid_setup where tenant_id = t);

    deal := null;
    select o.id into deal
      from opportunity_tenders ot
      join opportunities o on o.id = ot.opportunity_id and o.tenant_id = ot.tenant_id
     where ot.tenant_id = t and o.outcome = 'open'
     order by ot.closing_at asc nulls last, o.created_at asc, o.id
     limit 1;
    continue when deal is null;

    insert into tender_bid_setup (opportunity_id, tenant_id, ask, size, pass_mark, supervision_people)
    values (deal, t, 'both', 'complex', 70, 4)
    on conflict (opportunity_id) do nothing;

    if not exists (select 1 from tender_requirements where tenant_id = t and opportunity_id = deal) then
      insert into tender_requirements (tenant_id, opportunity_id, title, points, mandatory, department, due_date, status, source_ref, sort_order)
      values
        (t, deal, 'Execution methodology',              20, true,  'Construction', current_date + 6,  'doing', 'Instructions to bidders', 0),
        (t, deal, 'Safety (HSE) plan',                  15, true,  'Safety',       current_date + 6,  'doing', 'Instructions to bidders', 1),
        (t, deal, 'Schedule, level 2',                  15, true,  'Planning',     current_date + 7,  'todo',  'Scope of work',           2),
        (t, deal, 'Quality plan',                       10, true,  'Quality',      current_date + 7,  'ready', 'Scope of work',           3),
        (t, deal, 'Company experience and references',  15, true,  'Tendering',    current_date + 3,  'ready', 'Evaluation criteria',     4),
        (t, deal, 'Manpower plan',                      10, false, 'Planning',     current_date + 8,  'todo',  null,                      5),
        (t, deal, 'Equipment plan',                      5, false, 'Planning',     current_date + 8,  'todo',  null,                      6),
        (t, deal, 'Long-lead items plan',               10, false, 'Procurement',  current_date - 1,  'doing', null,                      7);
    end if;

    if not exists (select 1 from tender_schedule_activities where tenant_id = t and opportunity_id = deal) then
      insert into tender_schedule_activities (tenant_id, opportunity_id, name, start_week, weeks, people, man_hours, equipment, source, sort_order)
      values
        (t, deal, 'Mobilisation and site set-up',       1,  4, 18,  3456, 'Site offices, generator',        'planner', 0),
        (t, deal, 'Earthworks and excavation',          3, 10, 32, 15360, 'Excavators, tippers, rollers',   'planner', 1),
        (t, deal, 'Reinforced concrete structures',     9, 20, 64, 61440, 'Batching plant, pumps, cranes',  'planner', 2),
        (t, deal, 'Pipework and mechanical equipment', 22, 14, 40, 26880, 'Mobile crane, welding sets',     'planner', 3),
        (t, deal, 'Testing and commissioning',         34,  6, 14,  4032, 'Test pumps and instruments',     'planner', 4);
    end if;

    if not exists (select 1 from tender_bid_register where tenant_id = t and opportunity_id = deal) then
      insert into tender_bid_register (tenant_id, opportunity_id, kind, title, department, status, cover, likelihood, impact, amount, sort_order)
      values
        (t, deal, 'review',    'Contract terms and delay damages',  'Legal',        'doing', null,                           null,     null,     null,  0),
        (t, deal, 'review',    'Payment terms and cash flow',       'Finance',      'todo',  null,                           null,     null,     null,  1),
        (t, deal, 'review',    'Constructability of the structures','Construction', 'done',  null,                           null,     null,     null,  2),
        (t, deal, 'deviation', 'Pump hire excludes standby days',   'Procurement',  'todo',  'Covered by an allowance',      null,     null,     22500, 0),
        (t, deal, 'deviation', 'Liner supplier excludes testing',   'Procurement',  'doing', 'Testing priced separately',    null,     null,     27000, 1),
        (t, deal, 'risk',      'Dewatering may be needed',          'Construction', 'todo',  'Contingency in the estimate',  'medium', 'high',   65000, 0),
        (t, deal, 'risk',      'Late access to part of the site',   'Planning',     'todo',  'Programme float',              'low',    'high',   30000, 1),
        (t, deal, 'risk',      'Local workforce target on site',    'HR',           'doing', 'Recruitment plan',             'medium', 'medium', 24000, 2);
    end if;
  end loop;
end $seed$;

-- Check: the demo tender that now has a technical bid (no row = the demo workspace has no open tender).
select t.slug, o.ref, o.title,
       (select count(*) from tender_requirements r where r.opportunity_id = s.opportunity_id and r.tenant_id = s.tenant_id) as requirements,
       (select count(*) from tender_schedule_activities a where a.opportunity_id = s.opportunity_id and a.tenant_id = s.tenant_id) as schedule_rows,
       (select count(*) from tender_bid_register g where g.opportunity_id = s.opportunity_id and g.tenant_id = s.tenant_id) as register_entries
  from tender_bid_setup s
  join tenants t on t.id = s.tenant_id and t.is_demo = true
  join opportunities o on o.id = s.opportunity_id and o.tenant_id = s.tenant_id;
