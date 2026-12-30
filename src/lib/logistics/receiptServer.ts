import "server-only";
import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bad, dbFailure, isUuid, nextDocRef, type LgCtx } from "./server";
import { resolveDocType } from "./docTypeServer";
import { proposeLine, type PoLine, type ProposedLine } from "./receipt";
import type { UomRow } from "./uom";
import type { ReceiptKind, ReceiptStatus } from "./types";

export type ReceiptRow = Record<string, unknown> & {
  id: string; ref: string; kind: ReceiptKind; status: ReceiptStatus; type_id: string | null; warehouse_id: string; purchase_order_id: string | null;
  putaway_status: string; quality_status: string; stock_document_id: string | null;
};

export async function loadReceipt({ admin, tenantId }: LgCtx, id: string): Promise<ReceiptRow | null> {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("goods_receipts").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as ReceiptRow | null;
}

/** Units of the given products, grouped. */
export async function uomsOf(db: SupabaseClient, tenantId: string, ids: string[]): Promise<Map<string, UomRow[]>> {
  const out = new Map<string, UomRow[]>();
  if (ids.length === 0) return out;
  const { data } = await db.from("product_uoms").select("product_id, uom, factor").eq("tenant_id", tenantId).in("product_id", ids);
  for (const u of (data ?? []) as { product_id: string; uom: string; factor: number }[]) out.set(u.product_id, [...(out.get(u.product_id) ?? []), { uom: u.uom, factor: Number(u.factor) }]);
  return out;
}

/** The open lines of an order of this workspace, ready to be written as receipt lines. */
export async function linesFromPo(ctx: LgCtx, poId: unknown): Promise<
  { res: NextResponse } | { po: { id: string; ref: string; supplier_id: string | null }; lines: ProposedLine[] }
> {
  const { admin, tenantId } = ctx;
  if (!isUuid(poId)) return { res: bad("Purchase order not found", 404) };
  const { data: po } = await admin.from("purchase_orders").select("*").eq("id", poId).eq("tenant_id", tenantId).maybeSingle();
  if (!po) return { res: bad("Purchase order not found", 404) };
  const order = po as { id: string; ref: string; status: string; supplier_id: string | null; source?: string | null };
  if (order.source === "d365") return { res: bad("This order comes from Dynamics 365. Receive it there.", 409) };
  if (order.status === "cancelled" || order.status === "received") return { res: bad(`This order is ${order.status}`, 409) };
  const [{ data: rows, error }, { data: done }] = await Promise.all([
    admin.from("purchase_order_lines").select("id, description, uom, qty_ordered, rate, amount, product_id").eq("po_id", order.id).eq("tenant_id", tenantId).order("sl_no"),
    admin.from("purchase_order_line_receipts").select("purchase_order_line_id, qty_received").eq("tenant_id", tenantId),
  ]);
  if (error) return { res: dbFailure(error) };
  const poLines = (rows ?? []) as PoLine[];
  const received = new Map(((done ?? []) as { purchase_order_line_id: string; qty_received: number }[]).map((x) => [x.purchase_order_line_id, Number(x.qty_received)]));
  const ids = [...new Set(poLines.map((l) => l.product_id).filter(Boolean) as string[])];
  const { data: products } = ids.length
    ? await admin.from("products").select("id, uom, stock_managed").eq("tenant_id", tenantId).in("id", ids)
    : { data: [] };
  const byId = new Map(((products ?? []) as { id: string; uom: string | null; stock_managed: boolean }[]).map((p) => [p.id, p]));
  const uoms = await uomsOf(admin, tenantId, ids);
  const lines = poLines.flatMap((l) => {
    const p = l.product_id ? byId.get(l.product_id) : undefined;
    // A line that is not a stock item posts nothing; receiving it only marks the order line.
    const line = proposeLine({ ...l, product_id: p?.stock_managed ? p.id : null }, received.get(l.id) ?? 0, p?.uom ?? null, p ? uoms.get(p.id) ?? [] : []);
    return line ? [line] : [];
  });
  if (lines.length === 0) return { res: bad("Nothing is open on this order", 409) };
  return { po: { id: order.id, ref: order.ref, supplier_id: order.supplier_id }, lines };
}

/** Writes a draft receipt with its lines and takes it back when the lines cannot be saved. */
export async function insertReceipt(
  ctx: LgCtx, header: Record<string, unknown> & { kind: ReceiptKind; warehouse_id: string }, lines: Record<string, unknown>[],
) {
  const { admin, tenantId, userId } = ctx;
  const type = await resolveDocType(admin, tenantId, "receipt", header.kind, header.type_id);
  const ref = await nextDocRef(admin, tenantId, "goods_receipts", type.prefix);
  const { data, error } = await admin.from("goods_receipts").insert({ ...header, type_id: type.id, ref, tenant_id: tenantId, created_by: userId }).select("*").single();
  if (error) return { res: dbFailure(error, "That number was just taken, save again") };
  const row = data as ReceiptRow;
  const { error: lineError } = await admin.from("goods_receipt_lines").insert(lines.map((l, i) => ({ ...l, tenant_id: tenantId, receipt_id: row.id, line_no: i + 1 })));
  if (lineError) {
    await admin.from("goods_receipts").delete().eq("id", row.id).eq("tenant_id", tenantId);
    return { res: dbFailure(lineError) };
  }
  return { row };
}

export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
