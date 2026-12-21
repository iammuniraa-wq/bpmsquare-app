import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { getExtension } from "@/extensions/registry";
import { isIsoDay, resolvePlanSettings } from "@/lib/productionPlan/rules";
import { failureResponse, loadPlanConfig, openPlanRequest } from "@/lib/productionPlan/server";
import type { PlanSettings } from "@/lib/productionPlan/types";

// GET   /api/production-plan/settings   the working days, closed days and hollow-core type codes in force (any viewer of the module).
// PATCH /api/production-plan/settings   { workingDays?, closedDays?, hollowCoreTypes? }   workspace admin only; a key left out is kept. Stored in
//       tenants.config.production_plan beside the rest of the workspace's configuration, which is never touched.

export async function GET() {
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  try {
    const { settings } = await loadPlanConfig(gate.req.admin, gate.req.tenantId);
    return NextResponse.json({ settings, canEdit: gate.req.role === "admin" });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest) {
  const gate = await openPlanRequest({ admin: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const next: Partial<PlanSettings> = {};
  if ("workingDays" in body) {
    const d = body.workingDays;
    if (!Array.isArray(d) || d.length < 1 || !d.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) return NextResponse.json({ error: "Pick at least one working day" }, { status: 422 });
    next.workingDays = [...new Set(d as number[])].sort((a, b) => a - b);
  }
  if ("closedDays" in body) {
    const d = body.closedDays;
    if (!Array.isArray(d) || d.length > 400 || !d.every(isIsoDay)) return NextResponse.json({ error: "Closed days are dates, at most 400" }, { status: 422 });
    next.closedDays = [...new Set(d as string[])].sort();
  }
  if ("hollowCoreTypes" in body) {
    const d = body.hollowCoreTypes;
    if (!Array.isArray(d) || d.length > 40 || !d.every((x) => typeof x === "string" && x.trim().length > 0 && x.trim().length <= 30)) return NextResponse.json({ error: "Type codes are up to 30 characters each, at most 40" }, { status: 422 });
    next.hollowCoreTypes = [...new Set((d as string[]).map((x) => x.trim().toUpperCase()))];
  }
  if (Object.keys(next).length === 0) return NextResponse.json({ error: "Nothing to save" }, { status: 400 });
  try {
    const { data: row, error: readErr } = await admin.from("tenants").select("slug, config").eq("id", tenantId).single();
    if (readErr) return NextResponse.json({ error: "The settings could not be read" }, { status: 500 });
    const config = ((row as { config?: Record<string, unknown> | null }).config ?? {}) as Record<string, unknown>;
    const defaults = (await getExtension((row as { slug?: string | null }).slug ?? null)).productionPlanDefaults?.() ?? null;
    const old = (config.production_plan && typeof config.production_plan === "object" ? config.production_plan : {}) as Record<string, unknown>;
    const before = resolvePlanSettings(old, defaults);
    const merged = { ...old, ...next };
    const { error } = await admin.from("tenants").update({ config: { ...config, production_plan: merged } }).eq("id", tenantId);
    if (error) return NextResponse.json({ error: "The settings could not be saved" }, { status: 500 });
    const after = resolvePlanSettings(merged, defaults);
    const changes = (Object.keys(next) as (keyof PlanSettings)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => ({ field: ({ workingDays: "Working days", closedDays: "Closed days", hollowCoreTypes: "Hollow-core types" })[k], from: before[k], to: after[k] }));
    if (changes.length) {
      const who = await getAuthUser();
      await logChange(supabase, { tenantId, objectType: "tenants", objectId: tenantId, objectLabel: "Production plan settings", action: "update", actorId: who?.id ?? userId, actorEmail: who?.email, changes });
    }
    return NextResponse.json({ settings: after, canEdit: true });
  } catch (e) {
    return failureResponse(e);
  }
}
