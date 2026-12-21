import "server-only";
import { chunk } from "@/lib/erpInsights/pure";
import { logChangeBatch } from "@/lib/changeLog";
import { addDays, isIsoDay } from "./rules";
import { castingOverflow, decideBulk, lineLengthOf, lineOverflow, MAX_PLACES, type PlaceRow, type PlaceSource, type Refusal } from "./writes";
import { ENTRY_COLS, loadMouldsByIds, loadOnBoard, loadPlanConfig, loadPlanItems, loadProjectRows, loadUsedPieces, todayIso, UUID_RE, withLabels, type Failure, type PlanCtx } from "./server";
import type { PlaceRequest, PlaceResult } from "./types";

// The bulk write of the board: up to 500 places in one request, each checked in order against the live board and the places taken before it. Every id in
// the body is read again with the tenant. The unique indexes (a piece once, a casting once) are what stop two planners taking the same place; a row that
// meets one is read again and tried once more, then refused by name.

const INSERT_CHUNK = 100;

type Inserted = { row: PlaceRow; data: Record<string, unknown> };

const payload = (ctx: PlanCtx, r: PlaceRow, source: PlaceSource) => ({
  tenant_id: ctx.tenantId, project_id: r.item.project_id, element_item_id: r.item.id, piece_no: r.piece_no, mould_id: r.mould.id, plan_date: r.day, hours: r.item.hours,
  volume_m3: r.item.volume_m3, steel_t: r.item.steel_t, status: "planned", created_by: ctx.userId, slot_no: r.slot_no, length_m: r.length_m,
  thickness_mm: r.thickness_mm, strands: r.strands, source,
});

async function insertOne(ctx: PlanCtx, r: PlaceRow, source: PlaceSource): Promise<{ data: Record<string, unknown> } | { code: string | null }> {
  const { data, error } = await ctx.admin.from("production_plan_entries").insert(payload(ctx, r, source)).select(ENTRY_COLS).single();
  if (error) return { code: error.code ?? null };
  return { data: data as Record<string, unknown> };
}

/** A row that met a unique index: the board is read again and the place decided once more; one retry, then it is refused by name. */
async function retryRow(ctx: PlanCtx, r: PlaceRow, source: PlaceSource): Promise<{ data: Record<string, unknown> } | { why: string }> {
  const [onBoard, used, mouldMap, items, cfg, projects] = await Promise.all([
    loadOnBoard(ctx.admin, ctx.tenantId, [r.mould.id], r.day, r.day), loadUsedPieces(ctx.admin, ctx.tenantId, [r.item.id]), loadMouldsByIds(ctx.admin, ctx.tenantId, [r.mould.id]),
    loadPlanItems(ctx.admin, ctx.tenantId, ctx.userId, { itemIds: [r.item.id] }), loadPlanConfig(ctx.admin, ctx.tenantId), loadProjectRows(ctx.admin, ctx.tenantId),
  ]);
  const item = items[0], mould = mouldMap.get(r.mould.id);
  if (!item || !mould) return { why: "Someone else changed it first" };
  const again = decideBulk({
    places: [{ element_item_id: item.id, mould_id: mould.id, plan_date: r.day }], items: new Map([[item.id, item]]), moulds: mouldMap, onBoard, usedPieces: used,
    closedProjects: new Set(projects.filter((p) => p.status === "closed").map((p) => p.id)), today: todayIso(), settings: cfg.settings,
  });
  if (!again.accepted.length) return { why: `Someone else took that place first. ${again.refused[0]?.why ?? ""}`.trim() };
  const done = await insertOne(ctx, { ...again.accepted[0], index: r.index }, source);
  return "data" in done ? done : { why: "Someone else took that place first" };
}

async function insertRows(ctx: PlanCtx, rows: readonly PlaceRow[], source: PlaceSource): Promise<{ inserted: Inserted[]; refused: Refusal[] }> {
  const inserted: Inserted[] = [], refused: Refusal[] = [];
  const fail = (r: PlaceRow, why: string) => refused.push({ index: r.index, sku: r.item.sku, why });
  for (const part of chunk(rows, INSERT_CHUNK)) {
    const { data, error } = await ctx.admin.from("production_plan_entries").insert(part.map((r) => payload(ctx, r, source))).select(ENTRY_COLS);
    if (!error) {
      const byKey = new Map(((data ?? []) as Record<string, unknown>[]).map((d) => [`${d.element_item_id}|${d.piece_no}`, d]));
      for (const r of part) { const d = byKey.get(`${r.item.id}|${r.piece_no}`); if (d) inserted.push({ row: r, data: d }); else fail(r, "The piece could not be saved"); }
      continue;
    }
    if (error.code !== "23505") { for (const r of part) fail(r, "The piece could not be saved"); continue; }
    for (const r of part) {
      const one = await insertOne(ctx, r, source);
      if ("data" in one) { inserted.push({ row: r, data: one.data }); continue; }
      if (one.code !== "23505") { fail(r, "The piece could not be saved"); continue; }
      const again = await retryRow(ctx, r, source);
      if ("data" in again) inserted.push({ row: { ...r }, data: again.data }); else fail(r, again.why);
    }
  }
  return { inserted, refused };
}

/** After the insert: if two planners filled the same line or mould day at once, the newest rows go back, and only the ones this request made. */
async function takeBackOverflow(ctx: PlanCtx, inserted: Inserted[]): Promise<{ kept: Inserted[]; refused: Refusal[] }> {
  const ours = new Map(inserted.map((i) => [String(i.data.id), i]));
  const spots = new Map<string, PlaceRow>();
  for (const i of inserted) spots.set(`${i.row.mould.id}|${i.row.day}`, i.row);
  const gone = new Set<string>();
  for (const r of spots.values()) {
    const { data } = await ctx.admin.from("production_plan_entries").select("id, length_m, thickness_mm, strands").eq("tenant_id", ctx.tenantId).eq("mould_id", r.mould.id).eq("plan_date", r.day).order("created_at").order("id");
    const rows = ((data ?? []) as { id: string; length_m: number | string | null; thickness_mm: number | null; strands: number | null }[]).map((x) => ({ id: x.id, length_m: x.length_m === null ? null : Number(x.length_m), thickness_mm: x.thickness_mm, strands: x.strands }));
    if (!rows.length) continue;
    const over = r.mould.board === "hollow_core" ? lineOverflow(lineLengthOf(r.mould), rows) : castingOverflow(r.mould.casts_per_day, rows);
    for (const id of over) if (ours.has(id)) gone.add(id);
  }
  if (!gone.size) return { kept: inserted, refused: [] };
  await ctx.admin.from("production_plan_entries").delete().eq("tenant_id", ctx.tenantId).eq("status", "planned").in("id", [...gone]);
  return {
    kept: inserted.filter((i) => !gone.has(String(i.data.id))),
    refused: [...gone].map((id) => ({ index: ours.get(id)!.row.index, sku: ours.get(id)!.row.item.sku, why: "Someone else filled that place at the same moment" })),
  };
}

export async function placeBulk(ctx: PlanCtx, body: Record<string, unknown>, source: PlaceSource, actorEmail: string | null): Promise<{ ok: true; result: PlaceResult } | ({ ok: false } & Failure)> {
  const raw = body.places;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PLACES) return { ok: false, status: 422, error: `Place between 1 and ${MAX_PLACES} pieces at a time` };
  const places: PlaceRequest[] = raw.map((p) => {
    const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    return { element_item_id: String(o.element_item_id ?? ""), mould_id: String(o.mould_id ?? ""), plan_date: String(o.plan_date ?? "") };
  });
  const itemIds = [...new Set(places.map((p) => p.element_item_id).filter((x) => UUID_RE.test(x)))];
  const mouldIds = [...new Set(places.map((p) => p.mould_id).filter((x) => UUID_RE.test(x)))];
  const days = places.map((p) => p.plan_date).filter(isIsoDay).sort();

  const [items, moulds, cfg, projects, used] = await Promise.all([
    loadPlanItems(ctx.admin, ctx.tenantId, ctx.userId, { itemIds }), loadMouldsByIds(ctx.admin, ctx.tenantId, mouldIds), loadPlanConfig(ctx.admin, ctx.tenantId),
    loadProjectRows(ctx.admin, ctx.tenantId), loadUsedPieces(ctx.admin, ctx.tenantId, itemIds),
  ]);
  const onBoard = days.length ? await loadOnBoard(ctx.admin, ctx.tenantId, [...moulds.keys()], days[0], days[days.length - 1] || addDays(days[0], 0)) : [];
  const { accepted, refused } = decideBulk({
    places, items: new Map(items.map((i) => [i.id, i])), moulds, onBoard, usedPieces: used,
    closedProjects: new Set(projects.filter((p) => p.status === "closed").map((p) => p.id)), today: todayIso(), settings: cfg.settings,
  });

  const done = await insertRows(ctx, accepted, source);
  const back = await takeBackOverflow(ctx, done.inserted);
  const all = [...refused, ...done.refused, ...back.refused].sort((a, b) => a.index - b.index);
  const placed = await withLabels(ctx.admin, ctx.tenantId, back.kept.map((k) => k.data));

  await logChangeBatch(ctx.supabase, back.kept.map(({ row, data }) => ({
    tenantId: ctx.tenantId, objectType: "production_plan", objectId: String(data.id), objectLabel: `${row.item.sku} #${row.piece_no} · ${row.mould.name} · ${row.day}`, action: "create" as const,
    actorId: ctx.userId, actorEmail, changes: [{ field: "Mould", from: null, to: row.mould.name }, { field: "Day", from: null, to: row.day }],
  })));
  return { ok: true, result: { placed, refused: all } };
}
