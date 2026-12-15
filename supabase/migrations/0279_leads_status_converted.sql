-- leads.status: allow 'converted' (the lead became a deal).
-- LeadStatus and 0140's stage mapping already use it, but the baseline CHECK only allowed
-- new/inspecting/quoted/won/lost, so the lead -> deal conversion could never record it and the
-- lead stayed 'new'. Idempotent: drops whatever CHECK on leads mentions status, then adds one.

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'leads'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
      and pg_get_constraintdef(oid) ilike '%inspecting%'
  loop
    execute format('alter table leads drop constraint %I', c.conname);
  end loop;
end $$;

alter table leads add constraint leads_status_check
  check (status in ('new', 'inspecting', 'quoted', 'won', 'lost', 'converted'));
