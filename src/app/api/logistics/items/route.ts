import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { dbFailure, emptyPending, guard } from "@/lib/logistics/server";

/** The item picker of a stock document: items kept in stock, by name, SKU or barcode, with their other units. */
export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const q = (new URL(req.url).searchParams.get("q") ?? "").replace(/[,()%*\\]/g, " ").trim().slice(0, 60);
  let query = ctx.supabase.from("products").select("id, ref, name, sku, uom, track_batch, track_serial").eq("tenant_id", ctx.tenantId).eq("stock_managed", true);
  if (q) query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%,ref.ilike.%${q}%,barcode.eq.${q}`);
  const { data, error } = await query.order("name").limit(20);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const rows = (data ?? []) as { id: string }[];
  const { data: units } = rows.length
    ? await ctx.supabase.from("product_uoms").select("product_id, uom").eq("tenant_id", ctx.tenantId).in("product_id", rows.map((r) => r.id))
    : { data: [] };
  const byProduct = new Map<string, string[]>();
  for (const u of (units ?? []) as { product_id: string; uom: string }[]) byProduct.set(u.product_id, [...(byProduct.get(u.product_id) ?? []), u.uom]);
  return NextResponse.json({ rows: rows.map((r) => ({ ...r, units: byProduct.get(r.id) ?? [] })) });
}
