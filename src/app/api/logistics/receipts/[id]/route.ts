import { parseSerials } from "@/lib/logistics/serials";
import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, ownsRow } from "@/lib/logistics/server";
import { isDate, loadReceipt, uomsOf } from "@/lib/logistics/receiptServer";
import { baseQtyOf, poUnitFactor } from "@/lib/logistics/receipt";

type Line = Record<string, unknown> & { id: string; product_id: string | null; uom: string | null; batch_id: string | null };

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, controller } = ctx;
  const row = await loadReceipt(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const { data: lines, error } = await admin.from("goods_receipt_lines").select("*").eq("tenant_id", tenantId).eq("receipt_id", row.id).order("line_no");
  if (error) return dbFailure(error);
  const list = (lines ?? []) as Line[];
  const ids = [...new Set(list.map((l) => l.product_id).filter(Boolean) as string[])];
  const [products, po, supplier] = await Promise.all([
    ids.length ? admin.from("products").select("id, name, uom, track_batch, track_serial").eq("tenant_id", tenantId).in("id", ids) : Promise.resolve({ data: [] }),
    row.purchase_order_id ? admin.from("purchase_orders").select("id, ref").eq("id", row.purchase_order_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    row.supplier_id ? admin.from("suppliers").select("name").eq("id", row.supplier_id as string).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const byId = new Map(((products.data ?? []) as { id: string; name: string; uom: string | null; track_batch: boolean; track_serial: boolean }[]).map((p) => [p.id, p]));
  // Where each item already lies with the most quantity: the proposed place for putting it away.
  const proposed = new Map<string, string>();
  if (row.putaway_status === "open" && ids.length) {
    const { data: held } = await admin.from("stock_balances").select("product_id, qty, warehouse_bins!stock_balances_tenant_id_bin_id_fkey(code, kind)")
      .eq("tenant_id", tenantId).eq("warehouse_id", row.warehouse_id).eq("stock_status", "available").gt("qty", 0).in("product_id", ids).order("qty", { ascending: false });
    for (const b of (held ?? []) as unknown as { product_id: string; warehouse_bins: { code: string; kind: string } | null }[]) {
      if (b.warehouse_bins?.kind === "storage" && !proposed.has(b.product_id)) proposed.set(b.product_id, b.warehouse_bins.code);
    }
  }
  return NextResponse.json({
    ...row,
    controller,
    purchase_order: po.data,
    supplier_name: (supplier.data as { name: string } | null)?.name ?? null,
    // no_price tells everyone, not only controllers, that a stock line of an order carries no price and so is valued at the
    // moving average when posted; the cost itself stays with controllers.
    lines: list.map(({ unit_cost, ...l }) => ({ ...l, ...(controller ? { unit_cost } : {}), no_price: noOrderPrice(row, l, unit_cost), product: l.product_id ? byId.get(l.product_id) ?? null : null, proposed_bin: l.product_id ? proposed.get(l.product_id) ?? null : null })),
  });
}

function noOrderPrice(row: { kind: string; purchase_order_id: string | null }, line: Line, unitCost: unknown): boolean {
  return row.kind === "purchase" && !!row.purchase_order_id && !!line.product_id && !!line.purchase_order_line_id && !(Number(unitCost) > 0);
}

// Header facts and the received quantities of an open receipt. Items, units and costs stay as the order gave them.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const row = await loadReceipt(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const body = await req.json().catch(() => ({}));

  // custom_data may change at any time; the rest only while the receipt is open.
  if (body.custom_data && typeof body.custom_data === "object") {
    const custom = Object.fromEntries(Object.entries(body.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_")));
    const { error } = await admin.from("goods_receipts").update({ custom_data: custom, updated_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId);
    return error ? dbFailure(error) : NextResponse.json({ ok: true });
  }
  if (row.status !== "draft" && row.status !== "expected") return bad("Only an open receipt can be changed", 409);

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if ("warehouse_id" in body) {
    if (!(await ownsRow(admin, tenantId, "warehouses", body.warehouse_id))) return bad("Choose a warehouse", 422);
    patch.warehouse_id = body.warehouse_id;
  }
  for (const f of ["received_date", "expected_date"] as const) if (f in body) patch[f] = isDate(body[f]) ? body[f] : null;
  if ("supplier_delivery_note" in body) patch.supplier_delivery_note = String(body.supplier_delivery_note ?? "").trim().slice(0, 100) || null;
  if ("note" in body) patch.note = String(body.note ?? "").trim().slice(0, 500) || null;
  if (body.status === "draft" || body.status === "expected") patch.status = body.status;

  if (Array.isArray(body.lines)) {
    const { data } = await admin.from("goods_receipt_lines").select("id, product_id, uom").eq("tenant_id", tenantId).eq("receipt_id", row.id);
    const lines = new Map(((data ?? []) as Line[]).map((l) => [l.id, l]));
    const ids = [...new Set([...lines.values()].map((l) => l.product_id).filter(Boolean) as string[])];
    const [{ data: products }, uoms] = await Promise.all([
      ids.length ? admin.from("products").select("id, uom").eq("tenant_id", tenantId).in("id", ids) : Promise.resolve({ data: [] }),
      uomsOf(admin, tenantId, ids),
    ]);
    const base = new Map(((products ?? []) as { id: string; uom: string | null }[]).map((p) => [p.id, p.uom]));
    for (const raw of body.lines as Record<string, unknown>[]) {
      const line = lines.get(String(raw.id));
      if (!line) return bad("Line not found", 422);
      const q = Number(raw.qty);
      if (!Number.isFinite(q) || q < 0 || q >= 1e9) return bad("Quantity is not valid");
      const factor = line.product_id ? poUnitFactor(line.uom, base.get(line.product_id) ?? null, uoms.get(line.product_id) ?? []).factor : 0;
      const update: Record<string, unknown> = { qty: q, qty_base: baseQtyOf(q, factor), to_quality: raw.to_quality === true };
      if ("batch_no" in raw) { update.batch_no = String(raw.batch_no ?? "").trim().slice(0, 60) || null; update.batch_id = null; }
      if ("serials" in raw) update.serials = parseSerials(raw.serials);
      if ("expiry_date" in raw) update.expiry_date = isDate(raw.expiry_date) ? raw.expiry_date : null;
      const { error } = await admin.from("goods_receipt_lines").update(update).eq("id", line.id).eq("tenant_id", tenantId);
      if (error) return dbFailure(error);
    }
  }
  const { error } = await admin.from("goods_receipts").update(patch).eq("id", row.id).eq("tenant_id", tenantId).in("status", ["draft", "expected"]);
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "goods_receipts", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email });
  return NextResponse.json({ ok: true });
}
