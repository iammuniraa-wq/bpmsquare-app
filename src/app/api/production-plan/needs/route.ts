import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isIsoDay } from "@/lib/productionPlan/rules";
import { failureResponse, isMissingSchema, loadProject, openPlanRequest, PlanReadError } from "@/lib/productionPlan/server";

// PUT /api/production-plan/needs   { project_id, building, side, need_by | null }   the day the site needs one side of a building (side "" = the whole
// building). `need_by: null` removes it. The project is read again with the workspace before anything is written.

export async function PUT(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const building = typeof body.building === "string" ? body.building.trim() : "", side = typeof body.side === "string" ? body.side.trim() : "";
  if (building.length > 120) return NextResponse.json({ error: "A building name is up to 120 characters" }, { status: 422 });
  if (side.length > 60) return NextResponse.json({ error: "A side name is up to 60 characters" }, { status: 422 });
  if (body.need_by !== null && !isIsoDay(body.need_by)) return NextResponse.json({ error: "Choose a day, or leave it empty to remove it" }, { status: 422 });
  try {
    const project = await loadProject(admin, tenantId, body.project_id);
    if (!project) return NextResponse.json({ error: "That project is not in this workspace" }, { status: 422 });
    if (project.status === "closed") return NextResponse.json({ error: "The project is closed" }, { status: 409 });
    const where = { project_id: project.id, building, side };
    const { data: before, error: readErr } = await admin.from("production_site_needs").select("need_by").eq("tenant_id", tenantId).match(where).maybeSingle();
    if (readErr) return failureResponse(new PlanReadError(isMissingSchema(readErr), "site need"));
    const was = (before as { need_by: string } | null)?.need_by?.slice(0, 10) ?? null;
    const label = `Site need · ${project.name}${building ? ` · ${building}` : ""}${side ? ` · ${side}` : ""}`;
    if (body.need_by === null) {
      if (was === null) return NextResponse.json({ ok: true, need: null });
      const { error } = await admin.from("production_site_needs").delete().eq("tenant_id", tenantId).match(where);
      if (error) return NextResponse.json({ error: "The day could not be removed" }, { status: 500 });
    } else {
      const { error } = await admin.from("production_site_needs").upsert({ tenant_id: tenantId, ...where, need_by: body.need_by, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "project_id,building,side" });
      if (error) return NextResponse.json({ error: "The day could not be saved" }, { status: 500 });
    }
    if (was !== body.need_by) {
      const who = await getAuthUser();
      await logChange(supabase, { tenantId, objectType: "production_plan", objectId: project.id, objectLabel: label, action: "update", actorId: who?.id ?? userId, actorEmail: who?.email, changes: [{ field: "Needed on site", from: was, to: body.need_by }] });
    }
    return NextResponse.json({ ok: true, need: body.need_by === null ? null : { ...where, need_by: body.need_by } });
  } catch (e) {
    return failureResponse(e);
  }
}
