import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard } from "@/lib/logistics/server";
import { DEFAULT_REASONS, REASON_KINDS, type ReasonKind } from "@/lib/logistics/reasons";

type Row = { id: string; kind: ReasonKind; label: string; active: boolean; sort_order: number };

export async function GET() {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.supabase.from("logistics_reasons").select("id, kind, label, active, sort_order").eq("tenant_id", ctx.tenantId).order("sort_order");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const rows = (data ?? []) as Row[];
  // A kind with no list of its own offers the defaults (without an id: nothing is stored for them).
  const lists = Object.fromEntries(REASON_KINDS.map((kind) => {
    const own = rows.filter((r) => r.kind === kind);
    return [kind, own.length ? own.filter((r) => r.active).map((r) => ({ id: r.id as string | null, label: r.label })) : DEFAULT_REASONS[kind].map((label) => ({ id: null, label }))];
  }));
  return NextResponse.json({ lists });
}

/** { kind, labels: string[] } replaces the list of one kind. Removed reasons are switched off, not deleted: history keeps them. */
export async function PUT(req: NextRequest) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change reasons", 403);
  const b = await req.json().catch(() => ({}));
  const kind = REASON_KINDS.find((k) => k === b?.kind);
  if (!kind || !Array.isArray(b.labels)) return bad("Choose a list and its reasons");
  const labels = [...new Set((b.labels as unknown[]).map((l) => String(l).trim().slice(0, 80)).filter(Boolean))].slice(0, 40);
  const off = await admin.from("logistics_reasons").update({ active: false }).eq("tenant_id", tenantId).eq("kind", kind);
  if (off.error) return dbFailure(off.error);
  if (labels.length) {
    const { error } = await admin.from("logistics_reasons").upsert(labels.map((label, i) => ({ tenant_id: tenantId, kind, label, active: true, sort_order: i })), { onConflict: "tenant_id,kind,label" });
    if (error) return dbFailure(error);
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "logistics_settings", objectId: tenantId, objectLabel: `Reasons: ${kind}`, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: kind, from: null, to: labels.join(", ") }] });
  return NextResponse.json({ ok: true });
}
