import "server-only";
import type { LgCtx } from "./server";
import type { DeliveryRow } from "./deliveryServer";
import type { Sheet } from "@/lib/pdf/logistics/sheet";

export type DeliveryDoc = "note" | "pick" | "packing";

const address = (v: unknown): string =>
  !v ? "" : typeof v === "string" ? v : Object.values(v as Record<string, unknown>).filter((x) => typeof x === "string" && x).join(", ");

/** The three papers of a delivery. None of them carries a price. */
export async function deliverySheet(ctx: LgCtx, row: DeliveryRow, doc: DeliveryDoc): Promise<Omit<Sheet, "company">> {
  const { admin, tenantId } = ctx;
  const [{ data: lines }, { data: picks }, { data: packs }, { data: wh }, { data: account }, { data: supplier }] = await Promise.all([
    admin.from("delivery_lines").select("id, line_no, product_id, description, qty, uom").eq("tenant_id", tenantId).eq("delivery_id", row.id).order("line_no"),
    admin.from("delivery_picks").select("delivery_line_id, bin_id, batch_id, qty_planned_base, qty_picked_base, seq, status").eq("tenant_id", tenantId).eq("delivery_id", row.id).neq("status", "cancelled").order("seq"),
    admin.from("delivery_packages").select("package_no, kind, gross_weight_kg, length_cm, width_cm, height_cm").eq("tenant_id", tenantId).eq("delivery_id", row.id).order("package_no"),
    admin.from("warehouses").select("code, name").eq("id", row.warehouse_id).eq("tenant_id", tenantId).maybeSingle(),
    row.account_id ? admin.from("accounts").select("name").eq("id", row.account_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    row.supplier_id ? admin.from("suppliers").select("name").eq("id", row.supplier_id as string).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  type L = { id: string; product_id: string; description: string | null; qty: number; uom: string | null };
  type P = { delivery_line_id: string; bin_id: string | null; batch_id: string | null; qty_planned_base: number; qty_picked_base: number | null };
  const list = (lines ?? []) as L[];
  const pickRows = (picks ?? []) as P[];
  const ids = <T,>(xs: (T | null)[]) => [...new Set(xs.filter((x): x is T => !!x))];
  const [{ data: products }, { data: bins }, { data: batches }] = await Promise.all([
    admin.from("products").select("id, name, sku, uom").eq("tenant_id", tenantId).in("id", ids(list.map((l) => l.product_id))),
    admin.from("warehouse_bins").select("id, code").eq("tenant_id", tenantId).in("id", ids(pickRows.map((p) => p.bin_id))),
    admin.from("stock_batches").select("id, batch_no").eq("tenant_id", tenantId).in("id", ids(pickRows.map((p) => p.batch_id))),
  ]);
  const byId = new Map(((products ?? []) as { id: string; name: string; sku: string | null; uom: string | null }[]).map((p) => [p.id, p]));
  const bin = new Map(((bins ?? []) as { id: string; code: string }[]).map((b) => [b.id, b.code]));
  const batch = new Map(((batches ?? []) as { id: string; batch_no: string }[]).map((b) => [b.id, b.batch_no]));
  const lineById = new Map(list.map((l) => [l.id, l]));
  const w = wh as { code: string; name: string } | null;
  const facts: [string, string][] = [
    [row.kind === "supplier_return" ? "Supplier" : "Customer", ((row.kind === "supplier_return" ? supplier : account) as { name?: string } | null)?.name ?? ""], ["Ship to", address(row.ship_to)],
    ["Warehouse", w ? `${w.code} · ${w.name}` : ""], ["Date", String(row.shipped_at ?? row.planned_date ?? "").slice(0, 10)],
    ["Vehicle", String(row.vehicle_no ?? "")], ["Tracking", String(row.tracking_no ?? "")],
  ];
  if (doc === "pick") {
    return {
      title: "Pick list", ref: row.ref, facts,
      columns: ["Bin", "SKU", "Item", "Batch", "To pick", "Picked"],
      rows: pickRows.map((p) => {
        const product = byId.get(lineById.get(p.delivery_line_id)?.product_id ?? "");
        return [p.bin_id ? bin.get(p.bin_id) ?? "" : "", product?.sku ?? "", product?.name ?? "", p.batch_id ? batch.get(p.batch_id) ?? "" : "",
          `${Number(p.qty_planned_base)} ${product?.uom ?? ""}`, p.qty_picked_base == null ? "" : String(Number(p.qty_picked_base))];
      }),
      signatures: ["Picked by"],
    };
  }
  const itemRows = list.map((l) => {
    const p = byId.get(l.product_id);
    const batchNos = ids(pickRows.filter((x) => x.delivery_line_id === l.id).map((x) => x.batch_id)).map((b) => batch.get(b) ?? "").join(", ");
    return [p?.sku ?? "", p?.name ?? l.description ?? "", batchNos, `${Number(l.qty)} ${l.uom ?? ""}`];
  });
  if (doc === "packing") {
    type K = { package_no: number; kind: string; gross_weight_kg: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null };
    const packages = (packs ?? []) as K[];
    return {
      title: "Packing list", ref: row.ref,
      facts: [...facts, ["Packages", packages.map((k) => `${k.package_no} ${k.kind}${k.gross_weight_kg ? ` ${Number(k.gross_weight_kg)} kg` : ""}`).join("; ")]],
      columns: ["SKU", "Item", "Batch", "Quantity"], rows: itemRows, signatures: ["Packed by", "Received by"],
    };
  }
  return { title: row.kind === "supplier_return" ? "Return note" : "Delivery note", ref: row.ref, facts, columns: ["SKU", "Item", "Batch", "Quantity"], rows: itemRows, signatures: ["Delivered by", "Received by"] };
}
