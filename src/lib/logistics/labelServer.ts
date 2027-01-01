import "server-only";
import type { LgCtx } from "./server";
import { isUuid } from "./server";
import { labelText } from "./scan";
import type { Label, LabelKind } from "@/lib/pdf/logistics/labels";

/** The labels of the asked records of this workspace. Ids that are not its own find nothing. */
export async function buildLabels({ admin, tenantId }: LgCtx, kind: LabelKind, wanted: string[]): Promise<Label[]> {
  const ids = wanted.filter(isUuid);
  if (ids.length === 0) return [];
  const rows = async <T>(table: string, cols: string, column = "id", values: string[] = ids): Promise<T[]> => {
    const { data } = await admin.from(table).select(cols).eq("tenant_id", tenantId).in(column, values);
    return (data ?? []) as unknown as T[];
  };
  if (kind === "item") {
    const items = await rows<{ name: string; sku: string | null; ref: string | null; barcode: string | null; uom: string | null }>("products", "name, sku, ref, barcode, uom");
    return items.flatMap((p) => {
      const code = p.barcode || p.sku || p.ref;
      return code ? [{ title: p.name.slice(0, 40), lines: [[p.sku, p.uom].filter(Boolean).join(" · ")], barcode: code, qr: labelText("I", code) }] : [];
    });
  }
  if (kind === "bin") {
    const bins = await rows<{ code: string; zone: string | null; warehouses: { code: string } | null }>("warehouse_bins", "code, zone, warehouses!warehouse_bins_tenant_id_warehouse_id_fkey(code)");
    return bins.sort((a, b) => a.code.localeCompare(b.code)).map((b) => ({ title: b.code, lines: [[b.warehouses?.code, b.zone].filter(Boolean).join(" · ")], barcode: b.code, qr: labelText("L", b.code) }));
  }
  if (kind === "batch") {
    const batches = await rows<{ batch_no: string; expiry_date: string | null; product_id: string }>("stock_batches", "batch_no, expiry_date, product_id");
    const items = await rows<{ id: string; name: string; sku: string | null; ref: string | null }>("products", "id, name, sku, ref", "id", batches.map((b) => b.product_id));
    const byId = new Map(items.map((p) => [p.id, p]));
    return batches.map((b) => {
      const p = byId.get(b.product_id);
      return { title: b.batch_no, lines: [(p?.name ?? "").slice(0, 40), b.expiry_date ? `Expires ${b.expiry_date}` : ""].filter(Boolean), barcode: b.batch_no, qr: labelText("B", `${p?.sku ?? p?.ref ?? ""}|${b.batch_no}`) };
    });
  }
  const deliveries = await rows<{ id: string; ref: string; ship_to: unknown; account_id: string | null }>("deliveries", "id, ref, ship_to, account_id");
  const packages = await rows<{ delivery_id: string; package_no: number; kind: string; gross_weight_kg: number | null }>("delivery_packages", "delivery_id, package_no, kind, gross_weight_kg", "delivery_id", deliveries.map((d) => d.id));
  const accountIds = deliveries.map((d) => d.account_id).filter(Boolean) as string[];
  const accounts = accountIds.length ? await rows<{ id: string; name: string }>("accounts", "id, name", "id", accountIds) : [];
  const name = new Map(accounts.map((a) => [a.id, a.name]));
  return deliveries.flatMap((d) => {
    const own = packages.filter((p) => p.delivery_id === d.id).sort((a, b) => a.package_no - b.package_no);
    const shipTo = !d.ship_to ? "" : typeof d.ship_to === "string" ? d.ship_to : Object.values(d.ship_to as Record<string, unknown>).filter((x) => typeof x === "string" && x).join(", ");
    return own.map((p) => {
      const code = `${d.ref}-${p.package_no}`;
      return {
        title: d.ref,
        lines: [name.get(d.account_id ?? "") ?? "", shipTo, `Package ${p.package_no} of ${own.length}`, p.gross_weight_kg ? `${Number(p.gross_weight_kg)} kg` : ""].filter(Boolean),
        barcode: code, qr: labelText("K", code),
      };
    });
  });
}
