import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isIsoDay, moveProblem, placementProblem } from "@/lib/productionPlan/rules";
import { loadEntries, loadMould, loadPlanItems, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";

// PATCH  /api/production-plan/entries/[id]   { mould_id?, plan_date?, hours? }   moves a piece to another mould or day, or changes the hours it counts.
//        A released piece moves too (its D365 order then gets the new date); a cast piece never does.
// DELETE /api/production-plan/entries/[id]   back to "To plan": only a piece that is still only planned.

type Ctx = { params: Promise<{ id: string }> };

async function open(id: string, write: boolean) {
  if (!UUID_RE.test(id)) return { fail: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const gate = await openPlanRequest({ write });
  if (!gate.ok) return { fail: NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status }) };
  const { entries } = await loadEntries(gate.req.admin, gate.req.tenantId, { ids: [id] });
  if (!entries[0]) return { fail: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { req: gate.req, entry: entries[0] };
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const o = await open((await params).id, true);
  if (o.fail) return o.fail;
  const { req, entry } = o;
  const { admin, supabase, tenantId, userId } = req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const stuck = moveProblem(entry);
  if (stuck) return NextResponse.json({ error: stuck }, { status: 409 });

  const patch: Record<string, unknown> = {};
  const changes: { field: string; from: unknown; to: unknown }[] = [];
  const mould = "mould_id" in body ? await loadMould(admin, tenantId, body.mould_id) : await loadMould(admin, tenantId, entry.mould_id);
  if (!mould) return NextResponse.json({ error: "That mould is not in this workspace" }, { status: 422 });
  const day = "plan_date" in body ? body.plan_date : entry.plan_date;
  if (!isIsoDay(day)) return NextResponse.json({ error: "Choose a day" }, { status: 422 });
  let hours = entry.hours;
  if ("hours" in body) {
    const h = Number(body.hours);
    if (!Number.isFinite(h) || h < 0 || h > 48) return NextResponse.json({ error: "Hours must be between 0 and 48" }, { status: 422 });
    hours = Math.round(h * 100) / 100;
    if (hours !== entry.hours) { patch.hours = hours; changes.push({ field: "Hours", from: entry.hours, to: hours }); }
  }
  const moved = mould.id !== entry.mould_id || day !== entry.plan_date;
  if (moved) {
    const [item] = await loadPlanItems(admin, tenantId, userId, { itemIds: [entry.element_item_id] });
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const onDay = await loadEntries(admin, tenantId, { from: day, to: day, mouldId: mould.id });
    const problem = placementProblem({ element: { ...item, hours }, mould, day, entries: onDay.entries, count: 1, moving: entry });
    if (problem) return NextResponse.json({ error: problem }, { status: 422 });
    patch.mould_id = mould.id; patch.plan_date = day;
    if (mould.id !== entry.mould_id) changes.push({ field: "Mould", from: entry.mould_id, to: mould.name });
    if (day !== entry.plan_date) changes.push({ field: "Day", from: entry.plan_date, to: day });
  } else if ("hours" in patch) {
    const [item] = await loadPlanItems(admin, tenantId, userId, { itemIds: [entry.element_item_id] });
    const onDay = await loadEntries(admin, tenantId, { from: day, to: day, mouldId: mould.id });
    const problem = item ? placementProblem({ element: { ...item, hours }, mould, day, entries: onDay.entries, count: 1, moving: entry }) : null;
    if (problem) return NextResponse.json({ error: problem }, { status: 422 });
  }
  if (Object.keys(patch).length === 0) return NextResponse.json(entry);
  const { error } = await admin.from("production_plan_entries").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", entry.id).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: "The piece could not be changed" }, { status: 500 });
  const who = await getAuthUser();
  await logChange(supabase, { tenantId, objectType: "production_plan", objectId: entry.id, objectLabel: `${entry.sku} #${entry.piece_no}`, action: "update", actorId: who?.id ?? userId, actorEmail: who?.email, changes });
  return NextResponse.json({ ok: true, orderMoved: moved && entry.status === "released" ? entry.erp_order_ref : null });
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const o = await open((await params).id, true);
  if (o.fail) return o.fail;
  const { req, entry } = o;
  if (entry.status !== "planned") return NextResponse.json({ error: entry.status === "released" ? "It was released to D365. Move it instead." : "It is cast and stays on the record" }, { status: 409 });
  const { error } = await req.admin.from("production_plan_entries").delete().eq("id", entry.id).eq("tenant_id", req.tenantId);
  if (error) return NextResponse.json({ error: "The piece could not be taken off the board" }, { status: 500 });
  const who = await getAuthUser();
  await logChange(req.supabase, { tenantId: req.tenantId, objectType: "production_plan", objectId: entry.id, objectLabel: `${entry.sku} #${entry.piece_no}`, action: "delete", actorId: who?.id ?? req.userId, actorEmail: who?.email });
  return new NextResponse(null, { status: 204 });
}
