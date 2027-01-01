import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, guard } from "@/lib/logistics/server";
import { isDate } from "@/lib/logistics/receiptServer";

// GET ?date=YYYY-MM-DD: quantity and value of every item at the end of that day. Stock controllers only.
export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  if (!ctx.controller) return bad("Only a stock controller can see values", 403);
  const { admin, tenantId } = ctx;
  const asked = new URL(req.url).searchParams.get("date");
  const date = isDate(asked) ? asked : new Date().toISOString().slice(0, 10);
  const { data, error } = await admin.rpc("lg_valuation_at", { p_tenant: tenantId, p_date: date }).limit(5000);
  if (error) return isSchemaPending(error) || error.code === "PGRST202" ? NextResponse.json({ rows: [], needsDatabaseUpdate: true }) : dbFailure(error);
  const list = (data ?? []) as { product_id: string; qty: number; value: number }[];
  const products = new Map<string, { name: string; uom: string | null; category: string | null }>();
  for (let i = 0; i < list.length; i += 500) {
    const { data: found } = await admin.from("products").select("id, name, uom, category").eq("tenant_id", tenantId).in("id", list.slice(i, i + 500).map((r) => r.product_id));
    for (const p of (found ?? []) as { id: string; name: string; uom: string | null; category: string | null }[]) products.set(p.id, p);
  }
  const rows = list.map((r) => {
    const p = products.get(r.product_id);
    const qty = Number(r.qty);
    const value = Math.round(Number(r.value) * 100) / 100;
    return { product_id: r.product_id, name: p?.name ?? "", uom: p?.uom ?? "", category: p?.category ?? "", qty, value, average: qty ? Math.round((value / qty) * 100) / 100 : 0 };
  }).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return NextResponse.json({ date, rows, total: Math.round(rows.reduce((s, r) => s + r.value, 0) * 100) / 100 });
}
