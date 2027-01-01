import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { generateNextInvoiceRef } from "@/lib/invoiceRef";
import { defaultLineVat, einvoicingEnabled } from "@/lib/einvoicing/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { bad, dbFailure, guard, isUuid, ownsRow, type LgCtx } from "@/lib/logistics/server";
import { loadDelivery, type DeliveryRow } from "@/lib/logistics/deliveryServer";
import { billLines, type PricedLine, type ShippedLine } from "@/lib/logistics/delivery";

type Body = { picks?: unknown; allow_partial?: unknown; note?: unknown; packages?: unknown; name?: unknown };
type Pick = { pick_id?: unknown; qty?: unknown; reason_id?: unknown; bin_id?: unknown };
type Pack = { kind?: unknown; gross_weight_kg?: unknown; length_cm?: unknown; width_cm?: unknown; height_cm?: unknown };

const positive = (v: unknown, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < max ? n : null;
};

// POST release | pick | pack | ship | delivered | reverse | cancel | invoice. Everything that moves or holds stock is one
// lg_* call, one transaction.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, controller, settings } = ctx;
  const { id, action } = await params;
  const row = await loadDelivery(ctx, id);
  if (!row) return bad("Not found", 404);
  if (settings.stock_owner === "erp" && action !== "cancel" && action !== "invoice") return bad("Stock is kept in the ERP", 409);
  const body = (await req.json().catch(() => ({}))) as Body;
  const rpc = { p_tenant: tenantId, p_delivery_id: row.id };
  let change = action;
  let extra: Record<string, unknown> = {};

  if (action === "release") {
    const { data, error } = await admin.rpc("lg_release_delivery", { ...rpc, p_user: userId, p_allow_partial: body.allow_partial === true });
    if (error) return dbFailure(error);
    const result = data as { released: boolean; shortfalls: unknown[] };
    if (!result.released) return NextResponse.json({ error: "Not enough stock for every line", shortfalls: result.shortfalls }, { status: 409 });
    change = "released";
  } else if (action === "pick") {
    let picks: unknown = null;
    if (Array.isArray(body.picks)) {
      const list = (body.picks as Pick[]).filter((p) => isUuid(p.pick_id) && Number(p.qty) >= 0).slice(0, 500);
      for (const p of list) if (p.reason_id && !(await ownsRow(admin, tenantId, "logistics_reasons", p.reason_id))) return bad("Reason not found", 422);
      for (const p of list) if (p.bin_id && !(await ownsRow(admin, tenantId, "warehouse_bins", p.bin_id))) return bad("Bin not found", 422);
      picks = list.map((p) => ({ pick_id: p.pick_id, qty: Number(p.qty), reason_id: p.reason_id || null, ...(p.bin_id ? { bin_id: p.bin_id } : {}) }));
    }
    const { error } = await admin.rpc("lg_confirm_pick", { ...rpc, p_user: userId, p_picks: picks });
    if (error) return dbFailure(error);
    change = "picked";
  } else if (action === "pack") {
    if (row.status !== "picked" && row.status !== "packed") return bad("Finish picking first", 409);
    const packs = Array.isArray(body.packages) ? (body.packages as Pack[]).slice(0, 100) : [];
    if (packs.length === 0) return bad("Add at least one package");
    const rows = packs.map((p, i) => ({
      tenant_id: tenantId, delivery_id: row.id, package_no: i + 1,
      kind: ["carton", "pallet", "crate", "loose"].includes(String(p.kind)) ? String(p.kind) : "carton",
      gross_weight_kg: positive(p.gross_weight_kg, 1e6), length_cm: positive(p.length_cm, 1e5), width_cm: positive(p.width_cm, 1e5), height_cm: positive(p.height_cm, 1e5),
    }));
    const { error: clear } = await admin.from("delivery_packages").delete().eq("tenant_id", tenantId).eq("delivery_id", row.id);
    if (clear) return dbFailure(clear);
    const { error } = await admin.from("delivery_packages").insert(rows);
    if (error) return dbFailure(error);
    const weight = rows.reduce((s, r) => s + (r.gross_weight_kg ?? 0), 0);
    const { error: head } = await admin.from("deliveries").update({ status: "packed", package_count: rows.length, total_weight_kg: weight || null, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("tenant_id", tenantId);
    if (head) return dbFailure(head);
    change = "packed";
  } else if (action === "ship") {
    const { error } = await admin.rpc("lg_post_goods_issue", { ...rpc, p_user: userId });
    if (error) return dbFailure(error);
    change = "shipped";
  } else if (action === "delivered") {
    if (row.status !== "shipped") return bad("Ship it first", 409);
    const now = new Date().toISOString();
    const { error } = await admin.from("deliveries").update({ status: "delivered", delivered_at: now, pod_name: String(body.name ?? "").trim().slice(0, 100) || null, updated_at: now })
      .eq("id", row.id).eq("tenant_id", tenantId).eq("status", "shipped");
    if (error) return dbFailure(error);
    change = "delivered";
  } else if (action === "reverse") {
    if (!controller) return bad("Only a stock controller can reverse a posting", 403);
    const note = String(body.note ?? "").trim().slice(0, 500);
    if (!note) return bad("Say why it is reversed");
    const { error } = await admin.rpc("lg_reverse_goods_issue", { ...rpc, p_user: userId, p_note: note });
    if (error) return dbFailure(error);
    change = "reversed";
  } else if (action === "cancel") {
    const { error } = await admin.rpc("lg_cancel_delivery", rpc);
    if (error) return dbFailure(error);
    change = "cancelled";
  } else if (action === "invoice") {
    const made = await invoiceFromDelivery(ctx, row);
    if ("res" in made) return made.res;
    if (made.existing) return NextResponse.json({ invoice_id: made.id });
    change = `invoiced (${made.ref})`;
    extra = { invoice_id: made.id };
  } else return bad("Not found", 404);

  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "deliveries", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "status", from: row.status, to: change }] });
  return NextResponse.json({ ok: true, ...extra });
}

// A draft invoice for what left and is not billed yet. Asking twice opens the invoice that already exists.
async function invoiceFromDelivery(ctx: LgCtx, row: DeliveryRow): Promise<{ res: NextResponse } | { id: string; ref: string; existing: boolean }> {
  const { admin, tenantId, userId } = ctx;
  const gate = await assertObjectFeature(tenantId, "invoices");
  if (gate) return { res: gate as NextResponse };
  if (row.status !== "shipped" && row.status !== "delivered") return { res: bad("Ship it first", 409) };
  if (!row.account_id) return { res: bad("This delivery has no customer", 409) };
  const { data: lines } = await admin.from("delivery_lines").select("id, sales_order_line_id, product_id, description, uom, qty, qty_base, qty_shipped_base").eq("tenant_id", tenantId).eq("delivery_id", row.id).order("line_no");
  const shipped = (lines ?? []) as ShippedLine[];
  const { data: done, error: doneError } = await admin.from("invoice_lines").select("delivery_line_id, invoices!inner(id, ref, status)").eq("tenant_id", tenantId).in("delivery_line_id", shipped.map((l) => l.id));
  if (doneError) return { res: dbFailure(doneError) };
  type Done = { delivery_line_id: string; invoices: { id: string; ref: string; status: string } | { id: string; ref: string; status: string }[] };
  const live = ((done ?? []) as unknown as Done[]).map((d) => ({ line: d.delivery_line_id, inv: Array.isArray(d.invoices) ? d.invoices[0] : d.invoices })).filter((d) => d.inv && d.inv.status !== "cancelled");
  const orderLineIds = shipped.map((l) => l.sales_order_line_id).filter(Boolean) as string[];
  const { data: priced } = orderLineIds.length
    ? await admin.from("sales_order_lines").select("id, description, unit_price, discount_pct").eq("tenant_id", tenantId).in("id", orderLineIds)
    : { data: [] };
  const toBill = billLines(
    shipped.map((l) => ({ ...l, qty: Number(l.qty), qty_base: Number(l.qty_base), qty_shipped_base: Number(l.qty_shipped_base) })),
    ((priced ?? []) as PricedLine[]).map((p) => ({ ...p, unit_price: Number(p.unit_price), discount_pct: Number(p.discount_pct) })),
    new Set(live.map((d) => d.line)),
  );
  if (toBill.length === 0) {
    const first = live[0]?.inv;
    return first ? { id: first.id, ref: first.ref, existing: true } : { res: bad("Nothing was shipped to bill", 409) };
  }
  const einv = await einvoicingEnabled(admin, tenantId);
  const header = {
    tenant_id: tenantId, account_id: row.account_id, contact_id: row.contact_id, sales_order_id: row.sales_order_id, status: "draft",
    total: Math.round(toBill.reduce((s, l) => s + l.amount, 0) * 100) / 100, discount_type: "pct", discount_pct: 0, discount_fixed: 0, created_by: userId,
  };
  let invoice: { id: string; ref: string } | null = null;
  for (let attempt = 0; attempt < 3 && !invoice; attempt++) {
    const ref = await generateNextInvoiceRef(admin, tenantId);
    const { data, error } = await admin.from("invoices").insert({ ...header, ref }).select("id, ref").single();
    if (!error) invoice = data as { id: string; ref: string };
    else if (error.code !== "23505") return { res: dbFailure(error) };
  }
  if (!invoice) return { res: bad("That number was just taken, try again", 409) };
  const { error } = await admin.from("invoice_lines").insert(toBill.map((l, i) => ({ ...l, tenant_id: tenantId, invoice_id: invoice!.id, sl_no: String(i + 1), ...(einv ? defaultLineVat() : {}) })));
  if (error) {
    await admin.from("invoices").delete().eq("id", invoice.id).eq("tenant_id", tenantId);
    return { res: dbFailure(error) };
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "invoices", objectId: invoice.id, objectLabel: invoice.ref, action: "create", actorId: userId, actorEmail: user?.email, changes: [{ field: "Delivery", from: null, to: row.ref }] });
  return { ...invoice, existing: false };
}
