import "server-only";
import type { LgCtx } from "./server";
import { isUuid } from "./server";
import { parseCode, splitPackage, type ScanKind } from "./scan";

export type ScanHit = { kind: ScanKind; id: string; label: string; product_id?: string; uom?: string | null; delivery_id?: string };

/** One lookup for every scan field, always inside the workspace. The order decides when two things share a code. */
export async function resolveScan({ admin, tenantId }: LgCtx, raw: string, warehouseId: string | null): Promise<ScanHit | null> {
  const parsed = parseCode(raw);
  const value = parsed.value;
  if (!value) return null;
  const upper = value.toUpperCase();
  const want = (k: ScanKind) => !parsed.kind || parsed.kind === k;
  const one = async <T>(table: string, cols: string, column: string, v: string | number, extra: Record<string, string> = {}): Promise<T | null> => {
    let q = admin.from(table).select(cols).eq("tenant_id", tenantId).eq(column, v);
    for (const [k, x] of Object.entries(extra)) q = q.eq(k, x);
    const { data } = await q.limit(1);
    return ((data ?? [])[0] as T | undefined) ?? null;
  };

  const pack = want("package") ? splitPackage(value) : null;
  if (pack) {
    const d = await one<{ id: string; ref: string }>("deliveries", "id, ref", "ref", pack.ref);
    const p = d && (await one<{ id: string }>("delivery_packages", "id", "package_no", pack.no, { delivery_id: d.id }));
    if (d && p) return { kind: "package", id: p.id, label: `${d.ref}-${pack.no}`, delivery_id: d.id };
  }
  for (const [kind, table] of [["delivery", "deliveries"], ["receipt", "goods_receipts"], ["purchase_order", "purchase_orders"]] as const) {
    if (!want(kind)) continue;
    const r = await one<{ id: string; ref: string }>(table, "id, ref", "ref", upper);
    if (r) return { kind, id: r.id, label: r.ref };
  }
  if (want("bin") && warehouseId && isUuid(warehouseId)) {
    const b = await one<{ id: string; code: string }>("warehouse_bins", "id, code", "code", upper, { warehouse_id: warehouseId });
    if (b) return { kind: "bin", id: b.id, label: b.code };
  }
  type P = { id: string; name: string; uom: string | null };
  const product = (p: P): ScanHit => ({ kind: "product", id: p.id, product_id: p.id, label: p.name, uom: p.uom });
  if (want("product")) {
    const byBarcode = await one<P>("products", "id, name, uom", "barcode", value);
    if (byBarcode) return product(byBarcode);
    const unit = await one<{ id: string; product_id: string; uom: string }>("product_uoms", "id, product_id, uom", "barcode", value);
    if (unit) {
      const p = await one<P>("products", "id, name, uom", "id", unit.product_id);
      if (p) return { kind: "uom", id: unit.id, product_id: p.id, label: p.name, uom: unit.uom };
    }
    for (const column of ["sku", "ref"]) {
      const p = await one<P>("products", "id, name, uom", column, value);
      if (p) return product(p);
    }
  }
  if (want("batch")) {
    const sku = parsed.sku ? await one<P>("products", "id, name, uom", "sku", parsed.sku) : null;
    const b = await one<{ id: string; batch_no: string; product_id: string }>("stock_batches", "id, batch_no, product_id", "batch_no", value, sku ? { product_id: sku.id } : {});
    if (b) return { kind: "batch", id: b.id, product_id: b.product_id, label: b.batch_no };
  }
  return null;
}
