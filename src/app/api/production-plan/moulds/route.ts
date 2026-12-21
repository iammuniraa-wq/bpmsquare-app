import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { mouldFields } from "@/lib/productionPlan/moulds";
import { normaliseMould, openPlanRequest, isMissingSchema, withBay } from "@/lib/productionPlan/server";

// POST /api/production-plan/moulds   { name, board?, kind?, table_no?, slot?, bay?, casts_per_day?, length_m?, accepts?, capacity_hours?, erp_id?, erp_bay?, sort_order?,
//   down_from?, down_to?, down_note? }   adds a mould. The list comes with the board.

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, supabase, tenantId, userId } = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const f = mouldFields(body, true);
  if (!f.ok) return NextResponse.json({ error: f.error }, { status: 422 });
  const { data, error } = await withBay((cols) => admin.from("production_moulds").insert({ ...f.value, tenant_id: tenantId, created_by: userId }).select(cols).single());
  if (error) {
    if (isMissingSchema(error)) return NextResponse.json({ error: "A database update is needed before the production plan can be used. Ask your administrator to apply it." }, { status: 503 });
    return NextResponse.json({ error: error.code === "23505" ? "A mould with that name exists" : "The mould could not be saved" }, { status: error.code === "23505" ? 409 : 500 });
  }
  const mould = normaliseMould(data as unknown as Record<string, unknown>);
  const who = await getAuthUser();
  await logChange(supabase, { tenantId, objectType: "production_moulds", objectId: mould.id, objectLabel: mould.name, action: "create", actorId: who?.id ?? userId, actorEmail: who?.email });
  return NextResponse.json(mould, { status: 201 });
}
