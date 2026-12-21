import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { detailRowOf, failureResponse, loadItemDetails, loadPlanItems, loadProject, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";
import { detailColumns, patchItemDetails } from "@/lib/productionPlan/writes";

// PATCH /api/production-plan/items/[id]   width_mm, height_mm, thickness_mm, strands, openings, side, board, group_key   (an explicit list, nothing else is read)
// What a planner knows about the size and place of an item, kept beside the released drawing (which stays locked). A value set here is marked 'user';
// null clears it and its mark, so the drawing's own value shows again.

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  try {
    const [item] = await loadPlanItems(admin, tenantId, userId, { itemIds: [id] });
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const project = await loadProject(admin, tenantId, item.project_id);
    if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (project.status === "closed") return NextResponse.json({ error: "The project is closed" }, { status: 409 });
    if ("board" in body && body.board !== item.board && item.planned > 0) return NextResponse.json({ error: "Pieces of this item are on the board. Take them off before changing its board" }, { status: 409 });

    const current = detailRowOf((await loadItemDetails(admin, tenantId, [id])).get(id));
    const out = patchItemDetails(body, current, item.shape);
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: 422 });
    if (out.changes.length === 0) return NextResponse.json({ ok: true });

    const now = new Date().toISOString();
    const { error } = await admin.from("production_item_details").upsert({ tenant_id: tenantId, element_item_id: id, ...detailColumns(out.row), updated_by: userId, updated_at: now }, { onConflict: "element_item_id" });
    if (error) return NextResponse.json({ error: "The details could not be saved" }, { status: 500 });
    const who = await getAuthUser();
    await logChange(supabase, { tenantId, objectType: "production_plan", objectId: id, objectLabel: `${item.sku} details`, action: "update", actorId: who?.id ?? userId, actorEmail: who?.email, changes: out.changes });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
