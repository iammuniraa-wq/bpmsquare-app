import { NextResponse, type NextRequest } from "next/server";
import { logChangeBatch } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { freePieceNumbers, isIsoDay, placementProblem } from "@/lib/productionPlan/rules";
import { loadEntries, loadMould, loadPlanItems, openPlanRequest, ENTRY_COLS, UUID_RE } from "@/lib/productionPlan/server";

// POST /api/production-plan/entries   { element_item_id, mould_id, plan_date, count? }   plans `count` pieces (default 1) of an item on a mould and day.
// All or none: the first rule that fails answers 422 with its words. The item, the mould and the project are read here, in this workspace; nothing
// the body names is trusted.

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const { element_item_id: itemId, mould_id: mouldId, plan_date: day } = body;
  if (typeof itemId !== "string" || !UUID_RE.test(itemId)) return NextResponse.json({ error: "Choose an element" }, { status: 422 });
  if (!isIsoDay(day)) return NextResponse.json({ error: "Choose a day" }, { status: 422 });
  const count = Number.isInteger(body.count) ? Number(body.count) : 1;
  if (count < 1 || count > 500) return NextResponse.json({ error: "Plan between 1 and 500 pieces at a time" }, { status: 422 });

  const mould = await loadMould(admin, tenantId, mouldId);
  if (!mould) return NextResponse.json({ error: "That mould is not in this workspace" }, { status: 422 });
  const [item] = await loadPlanItems(admin, tenantId, userId, { itemIds: [itemId] });
  if (!item) return NextResponse.json({ error: "That element is not in this workspace" }, { status: 422 });
  const { data: project } = await admin.from("contract_projects").select("id, status").eq("id", item.project_id).eq("tenant_id", tenantId).maybeSingle();
  if (!project) return NextResponse.json({ error: "That element's project is not in this workspace" }, { status: 422 });
  if ((project as { status: string }).status === "closed") return NextResponse.json({ error: "The project is closed" }, { status: 409 });

  const onDay = await loadEntries(admin, tenantId, { from: day, to: day, mouldId: mould.id });
  if (onDay.pending) return NextResponse.json({ error: "A database update is needed before the production plan can be used. Ask your administrator to apply it." }, { status: 503 });
  const problem = placementProblem({ element: item, mould, day, entries: onDay.entries, count });
  if (problem) return NextResponse.json({ error: problem }, { status: 422 });

  const { data: usedRows } = await admin.from("production_plan_entries").select("piece_no").eq("tenant_id", tenantId).eq("element_item_id", item.id).limit(5000);
  const numbers = freePieceNumbers(item.pieces, ((usedRows ?? []) as { piece_no: number }[]).map((r) => r.piece_no), count);
  if (numbers.length < count) return NextResponse.json({ error: `Only ${numbers.length} piece${numbers.length === 1 ? "" : "s"} of ${item.sku} left to plan` }, { status: 422 });

  const { data, error } = await admin.from("production_plan_entries").insert(numbers.map((n) => ({
    tenant_id: tenantId, project_id: item.project_id, element_item_id: item.id, piece_no: n, mould_id: mould.id, plan_date: day, hours: item.hours,
    volume_m3: item.volume_m3, steel_t: item.steel_t, status: "planned", created_by: userId,
  }))).select(ENTRY_COLS);
  if (error) return NextResponse.json({ error: error.code === "23505" ? "Someone just planned one of those pieces. Try again." : "The pieces could not be planned" }, { status: error.code === "23505" ? 409 : 500 });

  const who = await getAuthUser();
  await logChangeBatch(supabase, ((data ?? []) as { id: string; piece_no: number }[]).map((r) => ({
    tenantId, objectType: "production_plan", objectId: r.id, objectLabel: `${item.sku} #${r.piece_no} · ${mould.name} · ${day}`, action: "create" as const, actorId: who?.id ?? userId, actorEmail: who?.email,
    changes: [{ field: "Mould", from: null, to: mould.name }, { field: "Day", from: null, to: day }],
  })));
  return NextResponse.json({ planned: numbers.length }, { status: 201 });
}
