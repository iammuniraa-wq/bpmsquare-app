import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { mouldFields } from "@/lib/productionPlan/moulds";
import { failureResponse, isMissingSchema, loadMould, normaliseMould, openPlanRequest, UUID_RE, withBay } from "@/lib/productionPlan/server";

// PATCH  /api/production-plan/moulds/[id]   name, kind, board, table_no, slot, bay, casts_per_day, length_m, accepts, capacity_hours, erp_id, erp_bay, sort_order, active,
//        down_from, down_to, down_note (an explicit list, nothing else is read). A mould with pieces on it cannot change its board.
// DELETE /api/production-plan/moulds/[id]   only a mould nothing was ever planned on; otherwise switch it off.

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  let before;
  try { before = await loadMould(admin, tenantId, id); } catch (e) { return failureResponse(e); }
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const f = mouldFields(body, false, before);
  if (!f.ok) return NextResponse.json({ error: f.error }, { status: 422 });
  if (Object.keys(f.value).length === 0) return NextResponse.json(before);
  if (f.value.board && f.value.board !== before.board) {
    const { count, error: countErr } = await admin.from("production_plan_entries").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("mould_id", id);
    if (countErr) return NextResponse.json({ error: "The mould could not be checked. Try again" }, { status: 500 });
    if ((count ?? 0) > 0) return NextResponse.json({ error: "Pieces are planned on this mould, so its board cannot change" }, { status: 409 });
  }
  const { data, error } = await withBay((cols) => admin.from("production_moulds").update({ ...f.value, updated_at: new Date().toISOString() }).eq("id", id).eq("tenant_id", tenantId).select(cols).single());
  if (error && isMissingSchema(error)) return NextResponse.json({ error: "The D365 bay needs a database update (migration 0288). Ask your administrator to apply it." }, { status: 503 });
  if (error) return NextResponse.json({ error: error.code === "23505" ? "A mould with that name exists" : "The mould could not be saved" }, { status: error.code === "23505" ? 409 : 500 });
  const who = await getAuthUser();
  const changes = diffForLog("production_moulds", before as unknown as Record<string, unknown>, f.value);
  if (changes.length) await logChange(supabase, { tenantId, objectType: "production_moulds", objectId: id, objectLabel: before.name, action: "update", actorId: who?.id ?? userId, actorEmail: who?.email, changes });
  return NextResponse.json(normaliseMould(data as unknown as Record<string, unknown>));
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  let before;
  try { before = await loadMould(admin, tenantId, id); } catch (e) { return failureResponse(e); }
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { count, error: countErr } = await admin.from("production_plan_entries").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("mould_id", id);
  if (countErr) return NextResponse.json({ error: "The mould could not be checked. Try again" }, { status: 500 });
  if ((count ?? 0) > 0) return NextResponse.json({ error: "Pieces were planned on this mould. Switch it off instead." }, { status: 409 });
  const { error } = await admin.from("production_moulds").delete().eq("id", id).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: "The mould could not be deleted" }, { status: 500 });
  const who = await getAuthUser();
  await logChange(supabase, { tenantId, objectType: "production_moulds", objectId: id, objectLabel: before.name, action: "delete", actorId: who?.id ?? userId, actorEmail: who?.email });
  return new NextResponse(null, { status: 204 });
}
