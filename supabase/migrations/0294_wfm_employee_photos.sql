-- 0294_wfm_employee_photos.sql
-- Optional profile picture per employee. NOT the face-match reference (wfm_face_enrollments, employees.enrolled_photo_path).
-- Service role only: RLS on, no policy (bpmsquarecore section 0 rule 3; WFM convention, 0062). The app reads and
-- writes this table only through createAdminSupabase(), with an explicit tenant filter on every query.
-- Files live in the private wfm bucket under {tenant_id}/profile-photo/{employee_id}/; that bucket keeps no
-- storage.objects policy for this folder (deny by default, service role only).
-- Safe to run more than once. The app works without it (no photos, initials everywhere).

create table if not exists wfm_employee_photos (
  employee_id  uuid primary key references employees(id) on delete cascade,
  tenant_id    uuid not null references tenants(id) on delete cascade,
  storage_path text not null,
  thumb_path   text not null,
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
create index if not exists wfm_employee_photos_tenant_idx on wfm_employee_photos (tenant_id);

alter table wfm_employee_photos enable row level security;
revoke all on wfm_employee_photos from anon, authenticated;

-- Leave out of attendance reports (owner decision 2026-12-27): for the product's own support staff, who sit in a
-- client's workspace as employees. True = left out of every attendance report and count (Time Summary, timesheets,
-- live board, dashboard tiles, analytics), for all dates. Login, access, punches and their own My Details are
-- untouched. employees is admin-write since 0062, so a member cannot set it on themselves.
alter table employees add column if not exists exclude_from_reports boolean not null default false;
