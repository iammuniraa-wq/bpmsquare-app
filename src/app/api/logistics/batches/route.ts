import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { dbFailure, emptyPending, guard, paging } from "@/lib/logistics/server";

type Batch = { id: string; product_id: string; batch_no: string; expiry_date: string | null; status: string; supplier_batch: string | null };

// GET ?expiring=true&q=: batches with what is left of each. "Expiring" means within 30 days, with stock.
export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  const q = (url.searchParams.get("q") ?? "").replace(/[,()%*\\]/g, " ").trim().slice(0, 60);
  const expiring = url.searchParams.get("expiring") === "true";

  let query = admin.from("stock_batches").select("id, product_id, batch_no, expiry_date, status, supplier_batch", { count: "exact" }).eq("tenant_id", tenantId);
  if (q) query = query.ilike("batch_no", `%${q}%`);
  if (expiring) {
    const { data: held, error } = await admin.from("stock_balances").select("batch_id").eq("tenant_id", tenantId).not("batch_id", "is", null).gt("qty", 0).limit(2000);
    if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
    const ids = [...new Set(((held ?? []) as { batch_id: string }[]).map((h) => h.batch_id))];
    const until = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    query = query.in("id", ids.slice(0, 500)).lte("expiry_date", until);
  }
  const { data, error, count } = await query.order("expiry_date", { ascending: true, nullsFirst: false }).order("batch_no").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const batches = (data ?? []) as Batch[];
  const [{ data: products }, { data: balances }] = batches.length
    ? await Promise.all([
        admin.from("products").select("id, name, uom").eq("tenant_id", tenantId).in("id", [...new Set(batches.map((b) => b.product_id))]),
        admin.from("stock_balances").select("batch_id, qty").eq("tenant_id", tenantId).in("batch_id", batches.map((b) => b.id)),
      ])
    : [{ data: [] }, { data: [] }];
  const byId = new Map(((products ?? []) as { id: string; name: string; uom: string | null }[]).map((p) => [p.id, p]));
  const held = new Map<string, number>();
  for (const b of (balances ?? []) as { batch_id: string; qty: number }[]) held.set(b.batch_id, (held.get(b.batch_id) ?? 0) + Number(b.qty));
  return NextResponse.json({
    rows: batches.map((b) => ({ ...b, name: byId.get(b.product_id)?.name ?? "", uom: byId.get(b.product_id)?.uom ?? "", qty: held.get(b.id) ?? 0 })),
    total: count ?? 0, page, page_size: size, controller: ctx.controller,
  });
}
