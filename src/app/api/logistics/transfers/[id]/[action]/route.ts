import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, ownsRow } from "@/lib/logistics/server";

// POST ship | receive | cancel. receive takes { quantities?: { lineId: baseQty }, bins?: { lineId: binId } }.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await guard("stock_transfers");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const { id, action } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data } = await admin.from("stock_transfers").select("id, ref, status, to_warehouse_id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  const row = data as { id: string; ref: string; status: string; to_warehouse_id: string } | null;
  if (!row) return bad("Not found", 404);
  const body = await req.json().catch(() => ({}));

  if (action === "ship" || action === "receive") {
    let received: Record<string, number> | null = null;
    if (action === "receive") {
      for (const [lineId, binId] of Object.entries((body?.bins ?? {}) as Record<string, unknown>)) {
        if (!binId) continue;
        if (!(await ownsRow(admin, tenantId, "warehouse_bins", binId)) || !isUuid(lineId)) return bad("Bin not found", 422);
        const { data: bin } = await admin.from("warehouse_bins").select("warehouse_id").eq("id", binId).eq("tenant_id", tenantId).maybeSingle();
        if ((bin as { warehouse_id?: string } | null)?.warehouse_id !== row.to_warehouse_id) return bad("Bin not found in the receiving warehouse", 422);
        const { error } = await admin.from("stock_transfer_lines").update({ to_bin_id: binId }).eq("id", lineId).eq("transfer_id", row.id).eq("tenant_id", tenantId);
        if (error) return dbFailure(error);
      }
      if (body?.quantities && typeof body.quantities === "object") {
        received = Object.fromEntries(Object.entries(body.quantities as Record<string, unknown>)
          .filter(([k]) => isUuid(k)).map(([k, v]) => [k, Number(v) || 0]));
      }
    }
    const { error } = await admin.rpc("lg_post_transfer", { p_tenant: tenantId, p_transfer_id: row.id, p_step: action, p_user: userId, p_received: received });
    if (error) return dbFailure(error);
  } else if (action === "cancel") {
    if (row.status !== "draft") return bad("Only a draft can be cancelled", 409);
    const { error } = await admin.from("stock_transfers").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId).eq("status", "draft");
    if (error) return dbFailure(error);
  } else return bad("Not found", 404);

  const { data: after } = await admin.from("stock_transfers").select("status").eq("id", row.id).eq("tenant_id", tenantId).maybeSingle();
  const status = (after as { status?: string } | null)?.status ?? row.status;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_transfers", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: action, from: row.status, to: status }] });
  return NextResponse.json({ ok: true, status });
}
