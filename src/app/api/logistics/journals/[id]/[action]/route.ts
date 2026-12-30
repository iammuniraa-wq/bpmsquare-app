import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard } from "@/lib/logistics/server";
import { loadJournal } from "@/lib/logistics/journalServer";
import { journalNeedsController } from "@/lib/logistics/settings";

// POST post | reverse | cancel. Posting and reversing run in the lg_* functions, one transaction each.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings, controller } = ctx;
  const { id, action } = await params;
  const row = await loadJournal(ctx, id);
  if (!row) return bad("Not found", 404);
  const body = await req.json().catch(() => ({}));

  if (action === "post") {
    if (!controller) {
      let value = 0;
      if (row.kind === "scrap") {
        const { data: lines } = await admin.from("stock_journal_lines").select("product_id, qty_base").eq("tenant_id", tenantId).eq("journal_id", row.id);
        const list = (lines ?? []) as { product_id: string; qty_base: number }[];
        const { data: costs } = await admin.from("stock_valuation").select("product_id, avg_cost").eq("tenant_id", tenantId).in("product_id", list.map((l) => l.product_id));
        const avg = new Map(((costs ?? []) as { product_id: string; avg_cost: number }[]).map((c) => [c.product_id, Number(c.avg_cost)]));
        value = list.reduce((sum, l) => sum + Number(l.qty_base) * (avg.get(l.product_id) ?? 0), 0);
      }
      if (journalNeedsController(row.kind, value, new Date().toISOString().slice(0, 10), settings)) return bad("A stock controller has to post this", 403);
    }
    const { error } = await admin.rpc("lg_post_journal", { p_tenant: tenantId, p_journal_id: row.id, p_user: userId });
    if (error) return dbFailure(error);
  } else if (action === "reverse") {
    if (!controller) return bad("Only a stock controller can reverse a posting", 403);
    const note = String(body?.note ?? "").trim().slice(0, 500);
    if (!note) return bad("Say why it is reversed");
    const { error } = await admin.rpc("lg_reverse_journal", { p_tenant: tenantId, p_journal_id: row.id, p_user: userId, p_note: note });
    if (error) return dbFailure(error);
  } else if (action === "cancel") {
    if (row.status !== "draft") return bad("Only a draft can be cancelled", 409);
    const { error } = await admin.from("stock_journals").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId).eq("status", "draft");
    if (error) return dbFailure(error);
  } else return bad("Not found", 404);

  const user = await getAuthUser();
  const to = action === "post" ? "posted" : action === "reverse" ? "reversed" : "cancelled";
  await logChange(admin, { tenantId, objectType: "stock_journals", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "status", from: row.status, to }] });
  return NextResponse.json({ ok: true, status: to });
}
