-- 0280_project_flow_approvals.sql
-- The project-after-award flow (config.contract_project_flow = 'drawings', default off): a drawing names the BOQ line it is for, an optional
-- approval can be asked from one person or recorded on their behalf, and a new revision can replace the open one without a release.
-- Additive and idempotent. A workspace without the setting behaves as before.

-- 1. The BOQ line a drawing is for. No foreign key: the line lives in standard_quote_lines or quote_lines, depending on the project's source.
--    The API checks the line against the project's own quote before it is written; a line that is gone reads as "no BOQ line".
alter table if exists drawings add column if not exists boq_line_id uuid;
create index if not exists drawings_project_idx on drawings (tenant_id, project_id) where project_id is not null;

-- 2. Who was asked, and, when a person records somebody else's answer, whose answer it was, how it came and who wrote it down.
--    The table keeps its select-only member policy (0221): every write goes through the API.
alter table if exists approval_requests add column if not exists asked_of uuid;
alter table if exists approval_requests add column if not exists decided_name text;
alter table if exists approval_requests add column if not exists decided_via text;
alter table if exists approval_requests add column if not exists decided_on date;
alter table if exists approval_requests add column if not exists recorded_by uuid;
alter table if exists approval_requests add column if not exists proof_path text;
alter table if exists approval_requests add column if not exists proof_name text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'approval_requests_decided_via_chk') then
    alter table approval_requests add constraint approval_requests_decided_via_chk
      check (decided_via is null or decided_via in ('app', 'phone', 'whatsapp', 'email', 'in_person'));
  end if;
end $$;

-- 3. An open revision (draft or in review) may be superseded by the one that replaces it. Everything else is the guard of 0255 unchanged:
--    a revision that left draft is never deleted, its file is fixed, a superseded one is final, a released one is never un-released.
create or replace function drawing_revisions_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' and pg_trigger_depth() <= 1 then
      raise exception 'A drawing revision that left draft cannot be deleted';
    end if;
    return old;
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.drawing_id is distinct from old.drawing_id or new.rev_no is distinct from old.rev_no then
    raise exception 'A drawing revision cannot change its drawing, tenant or number';
  end if;
  if old.status = 'superseded' then
    raise exception 'A superseded drawing revision is final';
  end if;
  if old.status <> 'draft' then
    if new.rev_label is distinct from old.rev_label or new.file_path is distinct from old.file_path
       or new.file_name is distinct from old.file_name or new.file_type is distinct from old.file_type
       or new.file_size is distinct from old.file_size or new.file_sha256 is distinct from old.file_sha256
       or new.source is distinct from old.source or new.source_ref is distinct from old.source_ref then
      raise exception 'The file and the label of a drawing revision are fixed once it was submitted';
    end if;
  end if;
  if old.status = 'draft' and new.status not in ('draft', 'in_review', 'superseded') then
    raise exception 'A draft drawing revision can only be submitted or replaced';
  end if;
  if old.status = 'in_review' and new.status not in ('in_review', 'draft', 'released', 'superseded') then
    raise exception 'A drawing revision in review is released, returned to draft or replaced';
  end if;
  if old.status = 'released' and new.status not in ('released', 'superseded') then
    raise exception 'A released drawing revision is never un-released: issue a new revision';
  end if;
  if old.status = 'released' and (new.released_by is distinct from old.released_by or new.released_at is distinct from old.released_at
                                  or new.effective_from is distinct from old.effective_from) then
    raise exception 'The release stamps of a drawing revision are set once';
  end if;
  return new;
end $$;

-- 4. Replace the open revision in one transaction: the old one is superseded and the new draft starts, or neither happens.
create or replace function replace_drawing_revision(p_tenant uuid, p_drawing uuid, p_old uuid, p_rev_no integer, p_rev_label text, p_notes text, p_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
begin
  perform 1 from drawings where id = p_drawing and tenant_id = p_tenant for update;
  if not found then raise exception 'Drawing not found'; end if;
  update drawing_revisions set status = 'superseded'
   where id = p_old and drawing_id = p_drawing and tenant_id = p_tenant and status in ('draft', 'in_review');
  if not found then raise exception 'That revision is not open any more'; end if;
  insert into drawing_revisions (tenant_id, drawing_id, rev_no, rev_label, status, source, notes, supersedes_rev_id, created_by)
  values (p_tenant, p_drawing, p_rev_no, p_rev_label, 'draft', 'upload', p_notes, p_old, p_user)
  returning id into new_id;
  return new_id;
end $$;
revoke all on function replace_drawing_revision(uuid, uuid, uuid, integer, text, text, uuid) from public;
revoke all on function replace_drawing_revision(uuid, uuid, uuid, integer, text, text, uuid) from anon, authenticated;
grant execute on function replace_drawing_revision(uuid, uuid, uuid, integer, text, text, uuid) to service_role;

notify pgrst, 'reload schema';
