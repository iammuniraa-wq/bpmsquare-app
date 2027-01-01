import "server-only";
import type { NextResponse } from "next/server";
import { bad, dbFailure, isUuid, nextDocRef, type LgCtx } from "./server";
import { resolveDocType } from "./docTypeServer";
import { uomsOf } from "./receiptServer";
import { toBaseQty } from "./uom";
import { openQty, type OrderLineIn } from "./delivery";

export type DeliveryRow = Record<string, unknown> & {
  id: string; ref: string; kind: "standard" | "no_order" | "supplier_return"; status: string; type_id: string | null; warehouse_id: string;
  account_id: string | null; contact_id: string | null; sales_order_id: string | null; stock_document_id: string | null; carrier_id: string | null;
};

export async function loadDelivery({ admin, tenantId }: LgCtx, id: string): Promise<DeliveryRow | null> {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("deliveries").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as DeliveryRow | null;
}

export type Fulfilment = { sales_order_line_id: string; qty_in_delivery: number; qty_shipped: number; qty_invoiced: number };

export async function fulfilmentOf({ admin, tenantId }: LgCtx, orderId: string): Promise<Map<string, Fulfilment>> {
  const { data } = await admin.from("sales_order_line_fulfilment").select("sales_order_line_id, qty_in_delivery, qty_shipped, qty_invoiced").eq("tenant_id", tenantId).eq("order_id", orderId);
  return new Map(((data ?? []) as Fulfilment[]).map((f) => [f.sales_order_line_id, f]));
}

export type NewDeliveryLine = { sales_order_line_id: string | null; goods_receipt_line_id?: string; product_id: string; description: string | null; qty: number; uom: string; qty_base: number };

/** The open stock lines of a confirmed order of this workspace. */
export async function linesFromOrder(ctx: LgCtx, orderId: unknown): Promise<
  { res: NextResponse } | { order: Record<string, unknown> & { id: string; ref: string; account_id: string }; lines: NewDeliveryLine[] }
> {
  const { admin, tenantId } = ctx;
  if (!isUuid(orderId)) return { res: bad("Sales order not found", 404) };
  const { data } = await admin.from("sales_orders").select("*").eq("id", orderId).eq("tenant_id", tenantId).maybeSingle();
  const order = data as (Record<string, unknown> & { id: string; ref: string; account_id: string; status: string }) | null;
  if (!order) return { res: bad("Sales order not found", 404) };
  if (order.status !== "confirmed") return { res: bad("Confirm the order first", 409) };
  const { data: rows, error } = await admin.from("sales_order_lines").select("id, line_no, description, product_id, qty, uom").eq("order_id", order.id).eq("tenant_id", tenantId).order("line_no");
  if (error) return { res: dbFailure(error) };
  const orderLines = (rows ?? []) as OrderLineIn[];
  const ids = [...new Set(orderLines.map((l) => l.product_id).filter(Boolean) as string[])];
  const { data: products } = ids.length ? await admin.from("products").select("id, name, uom, stock_managed").eq("tenant_id", tenantId).in("id", ids) : { data: [] };
  const byId = new Map(((products ?? []) as { id: string; name: string; uom: string | null; stock_managed: boolean }[]).map((p) => [p.id, p]));
  const uoms = await uomsOf(admin, tenantId, ids);
  const done = await fulfilmentOf(ctx, order.id);
  const lines: NewDeliveryLine[] = [];
  for (const l of orderLines) {
    const p = l.product_id ? byId.get(l.product_id) : undefined;
    if (!p?.stock_managed) continue;
    const f = done.get(l.id);
    const open = openQty(Number(l.qty), Number(f?.qty_in_delivery ?? 0), Number(f?.qty_shipped ?? 0));
    if (open <= 0) continue;
    const q = toBaseQty(open, l.uom, p.uom, uoms.get(p.id) ?? []);
    // An order unit the item does not know is counted as the base unit, as on a receipt.
    lines.push({ sales_order_line_id: l.id, product_id: p.id, description: l.description, qty: open, uom: q.ok ? q.uom : p.uom ?? "Nos", qty_base: q.ok ? q.qtyBase : open });
  }
  if (lines.length === 0) return { res: bad("Nothing on this order is left to deliver", 409) };
  return { order, lines };
}

/** Writes a draft delivery with its lines and takes it back when the lines cannot be saved. */
export async function insertDelivery(
  ctx: LgCtx, header: Record<string, unknown> & { kind: DeliveryRow["kind"]; warehouse_id: string }, lines: NewDeliveryLine[],
): Promise<{ res: NextResponse } | { row: DeliveryRow }> {
  const { admin, tenantId, userId } = ctx;
  const type = await resolveDocType(admin, tenantId, "delivery", header.kind, header.type_id);
  const ref = await nextDocRef(admin, tenantId, "deliveries", type.prefix);
  const { data, error } = await admin.from("deliveries").insert({ ...header, type_id: type.id, ref, tenant_id: tenantId, created_by: userId }).select("*").single();
  if (error) return { res: dbFailure(error, "That number was just taken, save again") };
  const row = data as DeliveryRow;
  const { error: lineError } = await admin.from("delivery_lines").insert(lines.map((l, i) => ({ ...l, tenant_id: tenantId, delivery_id: row.id, line_no: i + 1 })));
  if (lineError) {
    await admin.from("deliveries").delete().eq("id", row.id).eq("tenant_id", tenantId);
    return { res: dbFailure(lineError) };
  }
  return { row };
}

/** The warehouse a new delivery starts in: asked for, else the order's, else the default, else the only active one. */
export async function deliveryWarehouse(ctx: LgCtx, ...wanted: unknown[]): Promise<string | null> {
  const { admin, tenantId, settings } = ctx;
  const { data } = await admin.from("warehouses").select("id").eq("tenant_id", tenantId).eq("status", "active").order("code");
  const active = ((data ?? []) as { id: string }[]).map((w) => w.id);
  for (const id of [...wanted, settings.default_warehouse_id]) if (typeof id === "string" && active.includes(id)) return id;
  return active[0] ?? null;
}
