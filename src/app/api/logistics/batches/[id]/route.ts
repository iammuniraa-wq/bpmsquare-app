import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid } from "@/lib/logistics/server";

type Ctx = { params: Promise<{ id: string }> };

async function load(ctx: Extract<Awaited<ReturnType<typeof guard>>, { tenantId: string }>, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await ctx.admin.from("stock_batches").select("id, batch_no, status").eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
  return data as { id: string; batch_no: string; status: string } | null;
}

// The trace of one batch: where it came from and every place it went.
export async function GET(_req: NextRequest, { params }: Ctx) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const batch = await load(ctx, (await params).id);
  if (!batch) return bad("Not found", 404);
  const { admin, tenantId } = ctx;
  const { data, error } = await admin.from("stock_movements").select("id, document_id, movement_type, is_reversal, direction, qty, stock_documents(ref, posting_date, source_type, source_id)").eq("tenant_id", tenantId).eq("batch_id", batch.id).order("created_at").limit(1000);
  if (error) return dbFailure(error);
  type Doc = { ref: string; posting_date: string; source_type: string; source_id: string };
  type Move = { id: string; movement_type: string; is_reversal: boolean; direction: number; qty: number; stock_documents: Doc | null };
  const moves = (data ?? []) as unknown as Move[];
  const idsOf = (type: string) => [...new Set(moves.filter((m) => m.stock_documents?.source_type === type).map((m) => m.stock_documents!.source_id))];
  const load2 = async (table: string, cols: string, ids: string[]) =>
    ids.length ? ((await admin.from(table).select(cols).eq("tenant_id", tenantId).in("id", ids)).data ?? []) as unknown as Record<string, string>[] : [];
  const [receipts, deliveries] = await Promise.all([
    load2("goods_receipts", "id, ref, supplier_id, account_id", idsOf("goods_receipt")),
    load2("deliveries", "id, ref, supplier_id, account_id", idsOf("delivery")),
  ]);
  const parties = [...receipts, ...deliveries];
  const names = new Map<string, string>();
  for (const [table, key] of [["suppliers", "supplier_id"], ["accounts", "account_id"]] as const) {
    for (const r of await load2(table, "id, name", [...new Set(parties.map((p) => p[key]).filter(Boolean))])) names.set(r.id, r.name);
  }
  const bySource = new Map(parties.map((p) => [p.id, p]));
  return NextResponse.json({
    batch,
    rows: moves.map((m) => {
      const doc = m.stock_documents;
      const source = doc ? bySource.get(doc.source_id) : undefined;
      return {
        id: m.id, movement_type: m.movement_type, is_reversal: m.is_reversal, direction: m.direction, qty: Number(m.qty),
        date: doc?.posting_date ?? null, ref: source?.ref ?? doc?.ref ?? "",
        party: names.get(source?.supplier_id ?? "") ?? names.get(source?.account_id ?? "") ?? "",
      };
    }),
  });
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.controller) return bad("Only a stock controller can block a batch", 403);
  const batch = await load(ctx, (await params).id);
  if (!batch) return bad("Not found", 404);
  const status = (await req.json().catch(() => ({}))).status;
  if (status !== "ok" && status !== "blocked") return bad("Block or unblock");
  const { admin, tenantId, userId } = ctx;
  const { error } = await admin.from("stock_batches").update({ status }).eq("id", batch.id).eq("tenant_id", tenantId);
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_batches", objectId: batch.id, objectLabel: batch.batch_no, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "status", from: batch.status, to: status }] });
  return NextResponse.json({ ok: true });
}
