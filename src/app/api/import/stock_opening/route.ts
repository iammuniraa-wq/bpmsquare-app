import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { logChange } from "@/lib/changeLog";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { fetchAllRows, nameKey, readImportBody, summarise } from "@/lib/import/server";
import { STOCK_OPENING_SPEC } from "@/lib/import/logisticsSchema";
import type { RowOutcome } from "@/lib/import/types";
import { adminOnly, dwCaller, writer } from "@/lib/logistics/dw";
import { nextDocRef } from "@/lib/logistics/server";
import { toBaseQty, type UomRow } from "@/lib/logistics/uom";

const PER_JOURNAL = 500;

type Product = { id: string; sku: string | null; uom: string | null; track_batch: boolean; stock_managed: boolean };

/** Creates draft opening adjustments, one (or more, at 500 lines each) per warehouse. Nothing is posted here. */
export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId, userId, role } = ctx;
  const gate = await assertObjectFeature(tenantId, "stock_opening");
  if (gate) return gate;
  if (role !== "admin") return adminOnly();

  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const [warehouses, products, bins, units] = await Promise.all([
    fetchAllRows<{ id: string; code: string }>(supabase, "warehouses", "id, code", tenantId),
    fetchAllRows<Product>(supabase, "products", "id, sku, uom, track_batch, stock_managed", tenantId),
    fetchAllRows<{ id: string; warehouse_id: string; code: string }>(supabase, "warehouse_bins", "id, warehouse_id, code", tenantId),
    fetchAllRows<UomRow & { product_id: string }>(supabase, "product_uoms", "product_id, uom, factor", tenantId),
  ]);
  const whByCode = new Map(warehouses.map((w) => [nameKey(w.code), w.id]));
  const binByKey = new Map(bins.map((b) => [`${b.warehouse_id}:${nameKey(b.code)}`, b.id]));
  const byId = new Map(products.map((p) => [p.id, p]));
  const bySku = new Map<string, Product[]>();
  for (const p of products) if (p.sku) bySku.set(nameKey(p.sku), [...(bySku.get(nameKey(p.sku)) ?? []), p]);

  const outcomes: RowOutcome[] = [];
  const perWarehouse = new Map<string, { rowNum: number; line: Record<string, unknown>; productId: string }[]>();
  for (const { rowNum, values } of rows) {
    const fail = (reason: string) => outcomes.push({ rowNum, status: "failed", reason });
    const validated = validateRow(STOCK_OPENING_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) { fail(validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ")); continue; }
    const v = validated.values;
    const warehouseId = whByCode.get(nameKey(v.warehouse_code));
    if (!warehouseId) { fail(`Warehouse "${v.warehouse_code}" not found`); continue; }
    const matches = byId.get(v.item) ? [byId.get(v.item)!] : bySku.get(nameKey(v.item)) ?? [];
    if (matches.length !== 1) { fail(matches.length ? `SKU "${v.item}" matches several products` : `Item "${v.item}" not found`); continue; }
    const product = matches[0];
    const q = toBaseQty(Number(v.qty), v.uom ?? "", product.uom, units.filter((u) => u.product_id === product.id).map((u) => ({ uom: u.uom, factor: Number(u.factor) })));
    if (!q.ok) { fail(q.error); continue; }
    const binId = v.bin ? binByKey.get(`${warehouseId}:${nameKey(v.bin)}`) : null;
    if (v.bin && !binId) { fail(`Bin "${v.bin}" not found in this warehouse`); continue; }
    if (product.track_batch && !v.batch_no) { fail("This item needs a batch"); continue; }
    const cost = v.unit_cost ? Number(v.unit_cost) : null;
    if (cost !== null && !(cost >= 0 && cost < 1e9)) { fail("Cost is not a valid amount"); continue; }
    const list = perWarehouse.get(warehouseId) ?? [];
    list.push({
      rowNum, productId: product.id,
      line: {
        tenant_id: tenantId, product_id: product.id, qty: Number(v.qty), uom: q.uom, qty_base: q.qtyBase, bin_id: binId ?? null,
        batch_no: v.batch_no ?? null, expiry_date: v.expiry_date ?? null,
        unit_cost: cost === null ? null : Math.round((cost * Number(v.qty) / q.qtyBase) * 1e6) / 1e6,
      },
    });
    perWarehouse.set(warehouseId, list);
  }

  const { admin, actorEmail } = await writer();
  for (const [warehouseId, list] of perWarehouse) {
    for (let i = 0; i < list.length; i += PER_JOURNAL) {
      const chunk = list.slice(i, i + PER_JOURNAL);
      const failAll = (reason: string) => chunk.forEach((c) => outcomes.push({ rowNum: c.rowNum, status: "failed", reason }));
      const ref = await nextDocRef(admin, tenantId, "stock_journals", "SJ");
      const { data, error } = await admin.from("stock_journals")
        .insert({ tenant_id: tenantId, ref, kind: "opening", warehouse_id: warehouseId, posting_date: new Date().toISOString().slice(0, 10), note: "Imported opening stock", created_by: userId })
        .select("id").single();
      if (error || !data) { failAll("Could not create the adjustment"); continue; }
      const id = (data as { id: string }).id;
      const { error: lineError } = await admin.from("stock_journal_lines").insert(chunk.map((c, n) => ({ ...c.line, journal_id: id, line_no: n + 1 })));
      if (lineError) {
        await admin.from("stock_journals").delete().eq("id", id).eq("tenant_id", tenantId);
        failAll("Could not save the lines");
        continue;
      }
      const ids = [...new Set(chunk.map((c) => c.productId))].filter((p) => !byId.get(p)?.stock_managed);
      if (ids.length) await admin.from("products").update({ stock_managed: true }).eq("tenant_id", tenantId).in("id", ids);
      await logChange(admin, { tenantId, objectType: "stock_journals", objectId: id, objectLabel: ref, action: "create", actorId: userId, actorEmail, changes: [{ field: "imported lines", from: null, to: String(chunk.length) }] });
      chunk.forEach((c) => outcomes.push({ rowNum: c.rowNum, status: "inserted" }));
    }
  }
  return NextResponse.json(summarise(outcomes));
}
