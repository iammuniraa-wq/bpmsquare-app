import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { failureResponse, loadEntries, loadMouldsByIds, loadOnBoard, loadPlanConfig, loadPlanItems, openPlanRequest, todayIso, UUID_RE } from "@/lib/productionPlan/server";
import { castChange, decideMoves } from "@/lib/productionPlan/writes";

// PATCH  /api/production-plan/entries/[id]   { mould_id, plan_date }   moves a piece (the rules of the board decide), or { cast: true | false }   marks it cast
//        (a planned or released piece whose day has come) or takes the mark back. A released piece moves too (its D365 order then gets the new date).
// DELETE /api/production-plan/entries/[id]   back to "Not planned": only a piece that is still only planned.

type Ctx = { params: Promise<{ id: string }> };

async function open(id: string) {
  if (!UUID_RE.test(id)) return { fail: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return { fail: NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status }) };
  const { entries } = await loadEntries(gate.req.admin, gate.req.tenantId, { ids: [id] });
  if (!entries[0]) return { fail: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { req: gate.req, entry: entries[0] };
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const o = await open((await params).id);
    if (o.fail) return o.fail;
    const { req, entry } = o;
    const { admin, supabase, tenantId, userId } = req;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    const who = await getAuthUser();
    const log = { tenantId, objectType: "production_plan", objectId: entry.id, objectLabel: `${entry.sku} #${entry.piece_no}`, action: "update" as const, actorId: who?.id ?? userId, actorEmail: who?.email };

    if ("cast" in body) {
      if (typeof body.cast !== "boolean") return NextResponse.json({ error: "cast is true or false" }, { status: 422 });
      const { data: row } = await admin.from("production_plan_entries").select("released_at").eq("id", entry.id).eq("tenant_id", tenantId).maybeSingle();
      const change = castChange({ status: entry.status, plan_date: entry.plan_date, released_at: (row as { released_at: string | null } | null)?.released_at ?? null, sku: entry.sku }, body.cast, todayIso());
      if (!change.ok) return NextResponse.json({ error: change.error }, { status: 409 });
      const now = new Date().toISOString();
      const { error } = await admin.from("production_plan_entries").update({ status: change.status, cast_at: change.castNow ? now : null, cast_by: change.castNow ? userId : null, updated_at: now }).eq("id", entry.id).eq("tenant_id", tenantId);
      if (error) return NextResponse.json({ error: "The piece could not be changed" }, { status: 500 });
      await logChange(supabase, { ...log, changes: [{ field: "Status", from: entry.status, to: change.status }] });
      return NextResponse.json({ ok: true });
    }

    const mouldId = typeof body.mould_id === "string" ? body.mould_id : entry.mould_id;
    const day = typeof body.plan_date === "string" ? body.plan_date : entry.plan_date;
    const [moulds, items, cfg] = await Promise.all([loadMouldsByIds(admin, tenantId, [mouldId, entry.mould_id]), loadPlanItems(admin, tenantId, userId, { itemIds: [entry.element_item_id] }), loadPlanConfig(admin, tenantId)]);
    const onBoard = await loadOnBoard(admin, tenantId, [...moulds.keys()], day < entry.plan_date ? day : entry.plan_date, day > entry.plan_date ? day : entry.plan_date);
    const decided = decideMoves({ moves: [{ id: entry.id, mould_id: mouldId, plan_date: day }], entries: new Map([[entry.id, entry]]), items: new Map(items.map((i) => [i.id, i])), moulds, onBoard, today: todayIso(), settings: cfg.settings });
    if (!decided.ok) return NextResponse.json({ error: decided.refused[0].why }, { status: 422 });
    const m = decided.rows[0];
    if (m.mould.id === entry.mould_id && m.day === entry.plan_date) return NextResponse.json({ ok: true });
    const { error } = await admin.from("production_plan_entries").update({ mould_id: m.mould.id, plan_date: m.day, slot_no: m.slot_no, updated_at: new Date().toISOString() }).eq("id", entry.id).eq("tenant_id", tenantId);
    if (error) return NextResponse.json({ error: error.code === "23505" ? "Someone just took that place. Pick another" : "The piece could not be moved" }, { status: error.code === "23505" ? 409 : 500 });
    const before = moulds.get(entry.mould_id);
    await logChange(supabase, {
      ...log, changes: [
        ...(m.mould.id !== entry.mould_id ? [{ field: "Mould", from: before?.name ?? entry.mould_id, to: m.mould.name }] : []),
        ...(m.day !== entry.plan_date ? [{ field: "Day", from: entry.plan_date, to: m.day }] : []),
      ],
    });
    return NextResponse.json({ ok: true, orderMoved: entry.status === "released" ? entry.erp_order_ref : null });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const o = await open((await params).id);
    if (o.fail) return o.fail;
    const { req, entry } = o;
    if (entry.status !== "planned") return NextResponse.json({ error: entry.status === "released" ? "It was released to D365. Move it instead." : "It is cast and stays on the record" }, { status: 409 });
    const { error } = await req.admin.from("production_plan_entries").delete().eq("id", entry.id).eq("tenant_id", req.tenantId).eq("status", "planned");
    if (error) return NextResponse.json({ error: "The piece could not be taken off the board" }, { status: 500 });
    const who = await getAuthUser();
    await logChange(req.supabase, { tenantId: req.tenantId, objectType: "production_plan", objectId: entry.id, objectLabel: `${entry.sku} #${entry.piece_no}`, action: "delete", actorId: who?.id ?? req.userId, actorEmail: who?.email });
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return failureResponse(e);
  }
}
