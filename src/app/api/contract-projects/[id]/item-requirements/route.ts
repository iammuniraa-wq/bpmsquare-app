import { NextResponse, type NextRequest } from "next/server";
import { getAuthUser } from "@/lib/supabase-server";
import { loadProject, needsUpdate, openProjectRequest, UUID_RE } from "@/lib/contractProjects/server";
import { cleanLineInput } from "@/lib/contractProjects/itemRequirements";
import { addItemLines, listRequirements, refreshLines, removeLine, requirementSettings, sendLines, updateLine } from "@/lib/contractProjects/itemRequirementsServer";
import { planLink, writeFromPlan } from "@/lib/contractProjects/requirementPlanServer";
import { loadErpPlaces } from "@/lib/productionPlan/erpPlacesServer";
import { flagOn } from "@/lib/middleware/ops";

// The item requirements of a contract project (item, quantity, plan date, Table, Bay) and their push to D365.
// GET  -> { pending, lines, canEdit, canSend, linked, hold: why nothing can be sent | null, table_bay: { table, bay }, needs: what D365 insists on per line,
//          places: { tables, bays } read from D365, plan: { on, differs, moved: ids of sent lines the plan moved } }
// POST { action: "from_plan" }                       writes the production plan into the open lines (item + table + bay + day)
//      { action: "add_items" }                       one draft line per item made from the project's drawings
//      { action: "update", id, qty?, plan_date?, table_ref?, bay_ref? }   a draft or failed line
//      { action: "remove", id }                      a draft or failed line
//      { action: "send", ids? }                      workspace admin, integration middleware on; needs the project's D365 link
//      { action: "refresh", ids? }                   reads the sent lines back from D365
// Table and Bay are kept here and sent only when the connection names D365 fields for them. The workspace comes from the session; the project and
// every line are looked up with it, so another workspace's id matches nothing.

export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openProjectRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const { admin, tenantId, role, canEdit } = gate.req;
  const found = await loadProject(admin, tenantId, id);
  if (found.kind === "pending") return NextResponse.json({ error: needsUpdate().error, needsDatabaseUpdate: true }, { status: 503 });
  if (found.kind !== "ok") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [list, settings, middleware] = await Promise.all([listRequirements(admin, tenantId, id), requirementSettings(admin, tenantId), flagOn(admin, tenantId)]);
  const [places, plan] = await Promise.all([loadErpPlaces(admin, tenantId), planLink(admin, tenantId, id, list)]);
  return NextResponse.json({ pending: list.pending, lines: list.lines, places, plan, needs: settings.needs, canEdit, canSend: role === "admin" && middleware && settings.connected, linked: found.project.erp_id ? { id: found.project.erp_id } : null, hold: settings.hold, table_bay: settings.table_bay });
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openProjectRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const { admin, supabase, tenantId, userId, role } = gate.req;
  const found = await loadProject(admin, tenantId, id);
  if (found.kind === "pending") return NextResponse.json({ error: needsUpdate().error, needsDatabaseUpdate: true }, { status: 503 });
  if (found.kind !== "ok") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") return NextResponse.json({ error: "Send an action" }, { status: 400 });
  const lineId = typeof body.id === "string" && UUID_RE.test(body.id) ? body.id : null;
  const idList = Array.isArray(body.ids) ? (body.ids as unknown[]).filter((x): x is string => typeof x === "string" && UUID_RE.test(x)) : null;
  const done = (r: { ok: boolean; status?: number; error?: string }, extra: Record<string, unknown> = {}) => (r.ok ? NextResponse.json({ ok: true, ...extra }) : NextResponse.json({ error: r.error }, { status: r.status ?? 500 }));

  switch (body.action) {
    case "from_plan": { const r = await writeFromPlan(admin, tenantId, id, userId); return done(r, r.ok ? { changed: r.changed } : {}); }
    case "add_items": return done(await addItemLines(admin, tenantId, id, userId), {});
    case "update": {
      if (!lineId) return NextResponse.json({ error: "Name the line" }, { status: 400 });
      const clean = cleanLineInput(body);
      if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 422 });
      if (!Object.keys(clean.patch).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
      return done(await updateLine(admin, tenantId, id, lineId, clean.patch));
    }
    case "remove": return lineId ? done(await removeLine(admin, tenantId, id, lineId)) : NextResponse.json({ error: "Name the line" }, { status: 400 });
    case "send":
    case "refresh": {
      if (role !== "admin" || !(await flagOn(admin, tenantId))) return NextResponse.json({ error: "Only a workspace admin can send to D365" }, { status: 403 });
      if (body.action === "refresh") return done(await refreshLines(admin, tenantId, id, idList));
      // Nobody sends lines they have not seen: when the plan has moved on, the lines are brought up to date and shown first.
      const fresh = await writeFromPlan(admin, tenantId, id, userId);
      if (!fresh.ok) return done(fresh);
      if (fresh.changed) return NextResponse.json({ error: "The production plan changed. The lines are up to date now: check them and press Send again.", reload: true }, { status: 409 });
      const user = await getAuthUser();
      const r = await sendLines(admin, supabase, tenantId, id, { id: user?.id ?? userId, email: user?.email ?? null }, idList);
      return r.ok ? NextResponse.json({ ok: true, outcomes: r.outcomes, table_bay: r.table_bay }) : NextResponse.json({ error: r.error }, { status: r.status });
    }
    default: return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
}
