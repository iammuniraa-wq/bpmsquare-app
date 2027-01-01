import "server-only";
import type { LgCtx } from "./server";
import type { Returnable } from "./returns";

/** The lines of a shipped delivery with what already came back or is on its way back. */
export async function returnableDelivery({ admin, tenantId }: LgCtx, deliveryId: string): Promise<(Returnable & { unit_cost: number | null })[]> {
  const [{ data: lines }, { data: back }] = await Promise.all([
    admin.from("delivery_lines").select("id, product_id, qty, qty_base, qty_shipped_base, uom, unit_cost").eq("tenant_id", tenantId).eq("delivery_id", deliveryId).order("line_no"),
    admin.from("goods_receipt_lines").select("delivery_line_id, qty_base, goods_receipts!inner(delivery_id, status)").eq("tenant_id", tenantId).eq("goods_receipts.delivery_id", deliveryId),
  ]);
  const done = new Map<string, number>();
  for (const b of (back ?? []) as unknown as { delivery_line_id: string; qty_base: number; goods_receipts: { status: string } }[]) {
    if (b.goods_receipts.status === "cancelled" || b.goods_receipts.status === "reversed") continue;
    done.set(b.delivery_line_id, (done.get(b.delivery_line_id) ?? 0) + Number(b.qty_base));
  }
  type L = { id: string; product_id: string; qty: number; qty_base: number; qty_shipped_base: number; uom: string | null; unit_cost: number | null };
  return ((lines ?? []) as L[]).filter((l) => Number(l.qty_shipped_base) > 0).map((l) => ({
    line_id: l.id, product_id: l.product_id, uom: l.uom, done_base: done.get(l.id) ?? 0, unit_cost: l.unit_cost == null ? null : Number(l.unit_cost),
    qty: (Number(l.qty) * Number(l.qty_shipped_base)) / Number(l.qty_base), qty_base: Number(l.qty_shipped_base),
  }));
}

/** The lines of a posted receipt with what already went back to the supplier or is planned to. */
export async function returnableReceipt({ admin, tenantId }: LgCtx, receiptId: string): Promise<Returnable[]> {
  const { data: lines } = await admin.from("goods_receipt_lines").select("id, product_id, qty, qty_base, uom").eq("tenant_id", tenantId).eq("receipt_id", receiptId).order("line_no");
  type L = { id: string; product_id: string | null; qty: number; qty_base: number; uom: string | null };
  const stock = ((lines ?? []) as L[]).filter((l) => l.product_id && Number(l.qty_base) > 0);
  const { data: sent } = stock.length
    ? await admin.from("delivery_lines").select("goods_receipt_line_id, qty_base, deliveries!inner(status)").eq("tenant_id", tenantId).in("goods_receipt_line_id", stock.map((l) => l.id))
    : { data: [] };
  const done = new Map<string, number>();
  for (const s of (sent ?? []) as unknown as { goods_receipt_line_id: string; qty_base: number; deliveries: { status: string } }[]) {
    if (s.deliveries.status === "cancelled") continue;
    done.set(s.goods_receipt_line_id, (done.get(s.goods_receipt_line_id) ?? 0) + Number(s.qty_base));
  }
  return stock.map((l) => ({ line_id: l.id, product_id: l.product_id as string, qty: Number(l.qty), qty_base: Number(l.qty_base), uom: l.uom, done_base: done.get(l.id) ?? 0 }));
}
