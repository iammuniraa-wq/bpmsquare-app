import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { chunk } from "@/lib/erpInsights/pure";
import { getAuthUser } from "@/lib/supabase-server";
import { placeOf } from "@/lib/productionPlan/erpPlaces";
import { loadErpPlaces } from "@/lib/productionPlan/erpPlacesServer";
import { failureResponse, isMissingSchema, loadMouldsByIds, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";

// POST /api/production-plan/moulds/link   { links: [{ id, erp_id, erp_bay }] }   workspace admin: says which D365 table and bay each mould is. Only codes that
// are in the lists read from D365 are taken, and only moulds of this workspace. Nothing is sent to D365.

const MAX = 400;

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true, admin: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as { links?: unknown } | null;
  const raw = Array.isArray(body?.links) ? (body.links as Record<string, unknown>[]) : [];
  if (!raw.length || raw.length > MAX) return NextResponse.json({ error: `Send between 1 and ${MAX} moulds` }, { status: 400 });
  const places = await loadErpPlaces(admin, tenantId);
  if (!places.tables.length) return NextResponse.json({ error: "The D365 tables have not been read yet. Read Production resources on the Integration middleware page first." }, { status: 409 });

  const want = new Map<string, { erp_id: string; erp_bay: string | null }>();
  for (const l of raw) {
    if (!l || typeof l.id !== "string" || !UUID_RE.test(l.id)) return NextResponse.json({ error: "Name the mould" }, { status: 400 });
    const table = placeOf(places.tables, typeof l.erp_id === "string" ? l.erp_id : null);
    const bay = placeOf(places.bays, typeof l.erp_bay === "string" ? l.erp_bay : null);
    if (!table || (l.erp_bay && !bay)) return NextResponse.json({ error: `${String(!table ? l.erp_id : l.erp_bay).slice(0, 60)} is not in the D365 list` }, { status: 422 });
    want.set(l.id, { erp_id: table.id, erp_bay: bay?.id ?? null });
  }
  let moulds;
  try { moulds = await loadMouldsByIds(admin, tenantId, [...want.keys()]); } catch (e) { return failureResponse(e); }
  if (moulds.size !== want.size) return NextResponse.json({ error: "One of these moulds was not found. Load the plan again." }, { status: 404 });

  const who = await getAuthUser(), now = new Date().toISOString();
  const todo = [...want].filter(([id, v]) => { const m = moulds.get(id); return m && (m.erp_id !== v.erp_id || (m.erp_bay ?? null) !== v.erp_bay); });
  let linked = 0;
  for (const part of chunk(todo, 20)) {
    const done = await Promise.all(part.map(async ([id, v]) => {
      const { error } = await admin.from("production_moulds").update({ ...v, updated_at: now }).eq("id", id).eq("tenant_id", tenantId);
      if (error) return error;
      const before = moulds.get(id)!;
      await logChange(supabase, { tenantId, objectType: "production_moulds", objectId: id, objectLabel: before.name, action: "update", actorId: who?.id ?? userId, actorEmail: who?.email, changes: diffForLog("production_moulds", before as unknown as Record<string, unknown>, v) });
      return null;
    }));
    linked += done.filter((e) => e === null).length;
    const bad = done.find((e) => e !== null);
    if (bad) return NextResponse.json({ error: isMissingSchema(bad) ? "Linking needs a database update (migration 0288). Ask your administrator to apply it." : `${linked} linked, then one could not be saved. Press Link again.` }, { status: isMissingSchema(bad) ? 503 : 500 });
  }
  return NextResponse.json({ linked, same: want.size - todo.length });
}
