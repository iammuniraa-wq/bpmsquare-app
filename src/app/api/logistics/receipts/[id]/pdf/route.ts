import { NextResponse, type NextRequest } from "next/server";
import { bad, guard } from "@/lib/logistics/server";
import { loadReceipt } from "@/lib/logistics/receiptServer";
import { sheetResponse } from "@/lib/logistics/pdfResponse";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadReceipt(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const { tenantId, admin } = ctx;
  const [{ data: lines }, { data: wh }, { data: supplier }] = await Promise.all([
    admin.from("goods_receipt_lines").select("qty, qty_expected, uom, batch_no, description, product_id").eq("tenant_id", tenantId).eq("receipt_id", row.id).order("line_no"),
    admin.from("warehouses").select("code, name").eq("id", row.warehouse_id).eq("tenant_id", tenantId).maybeSingle(),
    row.supplier_id ? admin.from("suppliers").select("name").eq("id", row.supplier_id as string).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  type L = { qty: number; qty_expected: number | null; uom: string | null; batch_no: string | null; description: string | null; product_id: string | null };
  const list = (lines ?? []) as L[];
  const ids = [...new Set(list.map((l) => l.product_id).filter(Boolean) as string[])];
  const { data: products } = ids.length ? await admin.from("products").select("id, name, sku").eq("tenant_id", tenantId).in("id", ids) : { data: [] };
  const byId = new Map(((products ?? []) as { id: string; name: string; sku: string | null }[]).map((p) => [p.id, p]));
  const w = wh as { code: string; name: string } | null;
  return sheetResponse(ctx, {
    title: "Goods receipt note", ref: row.ref,
    facts: [
      ["Warehouse", w ? `${w.code} · ${w.name}` : ""], ["Date", String(row.received_date ?? "")], ["Supplier", (supplier as { name?: string } | null)?.name ?? ""],
      ["Supplier note", String(row.supplier_delivery_note ?? "")],
    ],
    columns: ["SKU", "Item", "Batch", "Expected", "Received"],
    rows: list.map((l) => {
      const p = l.product_id ? byId.get(l.product_id) : null;
      return [p?.sku ?? "", p?.name ?? l.description ?? "", l.batch_no ?? "", l.qty_expected == null ? "" : `${Number(l.qty_expected)} ${l.uom ?? ""}`, `${Number(l.qty)} ${l.uom ?? ""}`];
    }),
    signatures: ["Received by", "Delivered by"],
  });
}
