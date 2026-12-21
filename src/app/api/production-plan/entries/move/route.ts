import { NextResponse, type NextRequest } from "next/server";
import { logChangeBatch } from "@/lib/changeLog";
import { chunk } from "@/lib/erpInsights/pure";
import { getAuthUser } from "@/lib/supabase-server";
import { isIsoDay } from "@/lib/productionPlan/rules";
import { failureResponse, loadEntries, loadMouldsByIds, loadOnBoard, loadPlanConfig, loadPlanItems, openPlanRequest, todayIso, UUID_RE } from "@/lib/productionPlan/server";
import { decideMoves, MAX_PLACES, type MoveRequest } from "@/lib/productionPlan/writes";

// POST /api/production-plan/entries/move   { moves: [{ id, mould_id, plan_date }] }   moves up to 500 pieces, all or none (a mould that goes down moves
// its pieces together). The moving pieces leave their places first, then each is checked against the board in order; one refusal refuses the request
// and names every piece that does not fit.

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const raw = body && Array.isArray(body.moves) ? body.moves : null;
  if (!raw || raw.length < 1 || raw.length > MAX_PLACES) return NextResponse.json({ error: `Move between 1 and ${MAX_PLACES} pieces at a time` }, { status: 422 });
  const moves: MoveRequest[] = raw.map((m) => { const o = (m && typeof m === "object" ? m : {}) as Record<string, unknown>; return { id: String(o.id ?? ""), mould_id: String(o.mould_id ?? ""), plan_date: String(o.plan_date ?? "") }; });
  if (moves.some((m) => !UUID_RE.test(m.id) || !UUID_RE.test(m.mould_id) || !isIsoDay(m.plan_date))) return NextResponse.json({ error: "Each move needs a piece, a mould and a day" }, { status: 422 });
  try {
    const { entries } = await loadEntries(admin, tenantId, { ids: moves.map((m) => m.id) });
    const byId = new Map(entries.map((e) => [e.id, e]));
    const moulds = await loadMouldsByIds(admin, tenantId, [...moves.map((m) => m.mould_id), ...entries.map((e) => e.mould_id)]);
    const [items, cfg] = await Promise.all([loadPlanItems(admin, tenantId, userId, { itemIds: [...new Set(entries.map((e) => e.element_item_id))] }), loadPlanConfig(admin, tenantId)]);
    const days = [...moves.map((m) => m.plan_date), ...entries.map((e) => e.plan_date)].sort();
    const onBoard = await loadOnBoard(admin, tenantId, [...moulds.keys()], days[0], days[days.length - 1]);
    const decided = decideMoves({ moves, entries: byId, items: new Map(items.map((i) => [i.id, i])), moulds, onBoard, today: todayIso(), settings: cfg.settings });
    if (!decided.ok) return NextResponse.json({ error: decided.refused[0].why, refused: decided.refused }, { status: 422 });

    const rows = decided.rows;
    const now = new Date().toISOString();
    // Slots are cleared first so two pieces that swap places never meet the unique index half way.
    for (const part of chunk(rows.filter((r) => r.mould.board === "precast").map((r) => r.id), 200)) {
      const { error } = await admin.from("production_plan_entries").update({ slot_no: null }).eq("tenant_id", tenantId).in("id", part);
      if (error) return NextResponse.json({ error: "The pieces could not be moved. Nothing was changed" }, { status: 500 });
    }
    const done: typeof rows = [];
    let failed = null as string | null;
    for (const part of chunk(rows, 25)) {
      const res = await Promise.all(part.map((r) => admin.from("production_plan_entries").update({ mould_id: r.mould.id, plan_date: r.day, slot_no: r.slot_no, updated_at: now }).eq("id", r.id).eq("tenant_id", tenantId)));
      res.forEach((x, i) => { if (x.error) failed = x.error.code === "23505" ? "Someone just took one of those places. Nothing was changed" : "The pieces could not be moved. Nothing was changed"; else done.push(part[i]); });
      if (failed) break;
    }
    if (failed) {
      for (const r of done) await admin.from("production_plan_entries").update({ mould_id: r.from_mould_id, plan_date: r.from_day, slot_no: null }).eq("id", r.id).eq("tenant_id", tenantId);
      const back = new Map(entries.map((e) => [e.id, e.slot_no]));
      for (const r of rows) if (back.get(r.id) != null) await admin.from("production_plan_entries").update({ slot_no: back.get(r.id) }).eq("id", r.id).eq("tenant_id", tenantId);
      return NextResponse.json({ error: failed }, { status: failed.startsWith("Someone") ? 409 : 500 });
    }
    const who = await getAuthUser();
    await logChangeBatch(supabase, rows.map((r) => {
      const e = byId.get(r.id)!;
      return {
        tenantId, objectType: "production_plan", objectId: r.id, objectLabel: `${e.sku} #${e.piece_no}`, action: "update" as const, actorId: who?.id ?? userId, actorEmail: who?.email,
        changes: [
          ...(r.mould.id !== r.from_mould_id ? [{ field: "Mould", from: moulds.get(r.from_mould_id)?.name ?? r.from_mould_id, to: r.mould.name }] : []),
          ...(r.day !== r.from_day ? [{ field: "Day", from: r.from_day, to: r.day }] : []),
        ],
      };
    }).filter((l) => l.changes.length));
    return NextResponse.json({ moved: rows.length });
  } catch (e) {
    return failureResponse(e);
  }
}
