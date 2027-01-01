import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isUuid } from "@/lib/finance/server";

// DELETE -- undo an allocation (the invoice owes that amount again). Finance controllers only.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard(["receivables", "payables"], "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email } = ctx;
  if (!ctx.controller) return bad("Only a finance controller can undo an allocation", 403);
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: a } = await admin.from("fin_allocations").select("id, amount, debit_item_id").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!a) return bad("Not found", 404);
  const { data: item } = await admin.from("fin_open_items").select("control").eq("tenant_id", tenantId).eq("id", (a as { debit_item_id: string }).debit_item_id).maybeSingle();
  if (!item || !ctx.areas.includes((item as { control: string }).control === "ap" ? "payables" : "receivables")) return bad("Not found", 404);
  const { error } = await admin.rpc("fin_unallocate", { p_tenant: tenantId, p_allocation_id: id, p_user: userId });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_allocations", objectId: id, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "status", from: "active", to: "undone" }] });
  return NextResponse.json({ ok: true });
}
