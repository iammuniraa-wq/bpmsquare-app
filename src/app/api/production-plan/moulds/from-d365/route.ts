import { NextResponse } from "next/server";
import { logChange } from "@/lib/changeLog";
import { chunk } from "@/lib/erpInsights/pure";
import { getAuthUser } from "@/lib/supabase-server";
import { plantFromErp } from "@/lib/productionPlan/erpPlaces";
import { loadErpPlaces } from "@/lib/productionPlan/erpPlacesServer";
import { failureResponse, isMissingSchema, loadMoulds, openPlanRequest } from "@/lib/productionPlan/server";

// POST /api/production-plan/moulds/from-d365   workspace admin: makes the plant the one D365 has. Every D365 casting table and bed becomes a mould named
// as D365 names it, with its bay; numbered tables and lines D365 does not have are switched off (never deleted, what is planned on them stays and is
// listed back). Reads the stored D365 lists only; nothing is sent to D365.

export async function POST() {
  const gate = await openPlanRequest({ write: true, admin: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const places = await loadErpPlaces(admin, tenantId);
  if (!places.tables.length) return NextResponse.json({ error: "The D365 tables have not been read yet. Read Casting beds on the Integration middleware page first." }, { status: 409 });
  let moulds;
  try { moulds = (await loadMoulds(admin, tenantId)).moulds; } catch (e) { return failureResponse(e); }
  const plan = plantFromErp(places, moulds);
  if (!plan.rows.length) return NextResponse.json({ error: "D365 has no casting tables (T…) or beds (BED-…) in its list" }, { status: 422 });

  const who = await getAuthUser(), actorId = who?.id ?? userId, now = new Date().toISOString();
  const byId = new Map(moulds.map((m) => [m.id, m]));
  let added = 0, updated = 0;
  const fail = (e: { code?: string; message?: string }) => NextResponse.json({ error: isMissingSchema(e)
    ? "This needs a database update (migration 0288). Ask your administrator to apply it."
    : `${added} added and ${updated} updated, then one could not be saved. Press Load again.` }, { status: isMissingSchema(e) ? 503 : 500 });

  {
    for (const r of plan.rows) {
      const shape = { name: r.name, board: r.board, table_no: r.table_no, slot: r.slot, bay: r.bay, erp_id: r.erp_id, erp_bay: r.erp_bay, sort_order: r.sort_order, active: true };
      if (r.id) {
        const m = byId.get(r.id)!;
        const same = m.name === r.name && m.board === r.board && m.table_no === r.table_no && m.slot === r.slot && m.bay === r.bay && m.erp_id === r.erp_id
          && (m.erp_bay ?? null) === r.erp_bay && m.sort_order === r.sort_order && m.active;
        if (same) continue;
        const { error } = await admin.from("production_moulds").update({ ...shape, updated_at: now }).eq("id", r.id).eq("tenant_id", tenantId);
        if (error) return fail(error);
        updated++;
        await logChange(supabase, { tenantId, objectType: "production_moulds", objectId: r.id, objectLabel: r.name, action: "update", actorId, actorEmail: who?.email, changes: [{ field: "name", from: m.name, to: r.name }, { field: "erp_id", from: m.erp_id, to: r.erp_id }, { field: "active", from: m.active, to: true }] });
      } else {
        const hollow = r.board === "hollow_core";
        const { data, error } = await admin.from("production_moulds").insert({
          ...shape, tenant_id: tenantId, kind: hollow ? "Hollow-core line" : "Casting table", accepts: [], capacity_hours: hollow ? 16 : 8,
          casts_per_day: 1, length_m: hollow ? 125 : null, created_by: actorId,
        }).select("id").single();
        if (error) return fail(error);
        added++;
        await logChange(supabase, { tenantId, objectType: "production_moulds", objectId: data.id as string, objectLabel: r.name, action: "create", actorId, actorEmail: who?.email });
      }
    }
  }

  for (const part of chunk(plan.off, 100)) {
    const { error } = await admin.from("production_moulds").update({ active: false, updated_at: now }).eq("tenant_id", tenantId).in("id", part);
    if (error) return fail(error);
  }

  // What is still planned on a switched-off mould, so a planner can place it again.
  const today = now.slice(0, 10), waiting: string[] = [];
  for (const part of chunk(plan.off, 100)) {
    const { data } = await admin.from("production_plan_entries").select("mould_id, plan_date, element_item_id").eq("tenant_id", tenantId).in("mould_id", part).gte("plan_date", today).limit(50);
    const items = [...new Set((data ?? []).map((e) => e.element_item_id as string).filter(Boolean))];
    const { data: skus } = items.length ? await admin.from("element_items").select("id, sku").eq("tenant_id", tenantId).in("id", items) : { data: [] };
    const sku = new Map((skus ?? []).map((s) => [s.id as string, s.sku as string]));
    for (const e of data ?? []) waiting.push(`${sku.get(e.element_item_id as string) ?? "a piece"} on ${byId.get(e.mould_id as string)?.name ?? "a mould"}, ${String(e.plan_date).slice(0, 10)}`);
  }
  return NextResponse.json({ added, updated, same: plan.rows.length - added - updated, switched_off: plan.off.length, waiting: waiting.slice(0, 50) });
}
