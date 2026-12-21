import { NextResponse, type NextRequest } from "next/server";
import { logChangeBatch } from "@/lib/changeLog";
import { chunk } from "@/lib/erpInsights/pure";
import { getAuthUser } from "@/lib/supabase-server";
import { placeBulk } from "@/lib/productionPlan/placeServer";
import { failureResponse, loadEntries, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";
import { isSource, MAX_PLACES } from "@/lib/productionPlan/writes";

// POST   /api/production-plan/entries   { places: [{ element_item_id, mould_id, plan_date }], source? }   puts up to 500 pieces on the board, all or part.
//        Each place is checked in order; the refused ones come back named with the reason. 201 when at least one was placed, else 422 with the same body.
// DELETE /api/production-plan/entries   { ids }   takes pieces off the board. Only a planned piece goes; 204 when all went, else 200 { removed, left }.

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  if ("source" in body && !isSource(body.source)) return NextResponse.json({ error: "The source is user, suggested or excel" }, { status: 422 });
  const who = await getAuthUser();
  try {
    const out = await placeBulk(gate.req, body, isSource(body.source) ? body.source : "user", who?.email ?? null);
    if (!out.ok) return NextResponse.json({ error: out.error, ...(out.extra ?? {}) }, { status: out.status });
    if (out.result.placed.length === 0) return NextResponse.json({ error: out.result.refused[0]?.why ?? "Nothing was placed", ...out.result }, { status: 422 });
    return NextResponse.json(out.result, { status: 201 });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function DELETE(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const ids = body && Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string" && UUID_RE.test(x)))] : [];
  if (ids.length < 1 || ids.length > MAX_PLACES) return NextResponse.json({ error: `Take off between 1 and ${MAX_PLACES} pieces at a time` }, { status: 422 });
  try {
    const { entries } = await loadEntries(admin, tenantId, { ids });
    const found = new Map(entries.map((e) => [e.id, e]));
    const left: { id: string; sku: string; why: string }[] = [];
    for (const id of ids) if (!found.has(id)) left.push({ id, sku: "?", why: "That piece is not in this workspace" });
    const planned = entries.filter((e) => e.status === "planned");
    for (const e of entries) if (e.status !== "planned") left.push({ id: e.id, sku: e.sku, why: e.status === "released" ? "It was released to D365. Move it instead" : e.status === "cast" ? "It is cast and stays on the record" : "It is in repair and stays on the record" });
    for (const part of chunk(planned.map((e) => e.id), 200)) {
      const { error } = await admin.from("production_plan_entries").delete().eq("tenant_id", tenantId).eq("status", "planned").in("id", part);
      if (error) return NextResponse.json({ error: "The pieces could not be taken off the board" }, { status: 500 });
    }
    const who = await getAuthUser();
    await logChangeBatch(supabase, planned.map((e) => ({
      tenantId, objectType: "production_plan", objectId: e.id, objectLabel: `${e.sku} #${e.piece_no}`, action: "delete" as const, actorId: who?.id ?? userId, actorEmail: who?.email,
    })));
    if (left.length === 0) return new NextResponse(null, { status: 204 });
    return NextResponse.json({ removed: planned.length, left });
  } catch (e) {
    return failureResponse(e);
  }
}
