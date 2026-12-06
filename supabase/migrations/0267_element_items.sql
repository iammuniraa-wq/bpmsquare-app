-- 0267: "Create items and BOM" from released drawing elements (docs/design/pcbs-element-items-2026-12-07.md). Needs 0256 (the released
-- elements view) and 0226 (contract projects). Idempotent; safe to run twice. Hand-applied by the owner.
--
--   element_items               one row per finished item that the step made from an element: which product it is, which drawing revision it
--                               came from, how many pieces, what the rules left out, and the
--                               PROPOSED ROUTE (operation, hours, route group) as data for the later route push. The item and its bill of materials
--                               themselves are ordinary products and product_bom_lines rows: nothing here replaces them. RLS on, tenant SELECT
--                               policy only, no write policy: only the server (service role) writes, after checking the caller.
--   released_drawing_elements   the view of 0256 gains the element's `attrs` (the schedule's extra columns: rebar weights, anchor counts ...) as its
--                               LAST column. Still released revisions only, still service role only.
--
-- Until this runs, the step still creates items and bills of materials (matched by item number, so it never duplicates); it just cannot keep the
-- route proposal or the extra schedule columns, and the screen says so.

do $$
begin
  if to_regclass('public.released_drawing_elements') is null then
    raise exception 'Run 0256 (drawing elements) first, then run this again.';
  end if;
  if to_regclass('public.contract_projects') is null then
    raise exception 'Run 0226 (contract projects) first, then run this again.';
  end if;
end $$;

create table if not exists element_items (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  product_id    uuid not null references products(id) on delete cascade,
  sku           text not null check (char_length(sku) <= 120),
  project_id    uuid references contract_projects(id) on delete set null,
  drawing_id    uuid references drawings(id) on delete set null,
  revision_id   uuid references drawing_revisions(id) on delete set null,
  element_code  text,
  type_code     text,
  pieces        numeric(14,3) not null default 1,
  route         jsonb not null default '[]'::jsonb,
  left_out      jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- One element number is one item in a workspace: the second press updates this row, it never adds another.
create unique index if not exists element_items_tenant_sku_uniq on element_items (tenant_id, sku);
create index if not exists element_items_project_idx on element_items (tenant_id, project_id) where project_id is not null;
create index if not exists element_items_product_idx on element_items (tenant_id, product_id);

alter table element_items enable row level security;
drop policy if exists "element_items: tenant read" on element_items;
create policy "element_items: tenant read" on element_items for select
  using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()));

-- The one place a downstream feature may read elements from, now with the schedule's extra columns. A view can only gain columns at its END.
create or replace view released_drawing_elements as
  select e.id, e.tenant_id, e.drawing_id, e.revision_id, d.drawing_no, d.title as drawing_title, d.opportunity_id, d.project_id,
         r.rev_label, r.rev_no, r.released_at, r.effective_from,
         e.model_uid, e.element_code, e.element_type, e.building, e.wbs_item_id, e.level, e.qty, e.unit,
         e.volume_m3, e.area_m2, e.length_m, e.weight_t, e.weight_calculated, e.attrs
    from drawing_revision_elements e
    join drawing_revisions r on r.id = e.revision_id and r.tenant_id = e.tenant_id
    join drawings d on d.id = e.drawing_id and d.tenant_id = e.tenant_id
   where r.status = 'released';

revoke all on released_drawing_elements from public;
revoke all on released_drawing_elements from anon, authenticated;
grant select on released_drawing_elements to service_role;
