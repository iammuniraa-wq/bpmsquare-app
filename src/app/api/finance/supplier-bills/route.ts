import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, isUuid, nextRef, paging, readJson } from "@/lib/finance/server";
import { billType, linesFromOrder, readBill, replaceBillLines } from "@/lib/finance/bills";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET ?status&supplier_id&purchase_order_id&q&page -- supplier bills. GET ?prefill_po=<id> -- the lines a new bill for that
// order would start with (received and not yet billed). POST -- a draft bill or supplier credit (design 9.2).
export async function GET(req: NextRequest) {
  const ctx = await financeGuard("payables", "supplier_bills");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const f = url.searchParams;
  const prefill = f.get("prefill_po");
  if (prefill) {
    if (!isUuid(prefill)) return bad("Not found", 404);
    const { data: po } = await admin.from("purchase_orders").select("id, ref, supplier_id, source").eq("tenant_id", tenantId).eq("id", prefill).maybeSingle();
    if (!po) return bad("Not found", 404);
    if ((po as { source?: string | null }).source === "d365") return bad("The ERP keeps this purchase order; bill it there", 409);
    const { data: sup } = await admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).eq("id", po.supplier_id).maybeSingle();
    const fin = await invoiceFinance(admin, tenantId);
    return NextResponse.json({ order: { id: po.id, ref: po.ref }, supplier: sup, lines: await linesFromOrder(admin, tenantId, po.id, fin.vat ? fin.vatRate : 0) });
  }
  const { page, size, from, to } = paging(url);
  let q = admin.from("supplier_bills").select("id, ref, kind, supplier_id, supplier_ref, bill_date, due_date, purchase_order_id, status, match_status, total, entry_id", { count: "exact" }).eq("tenant_id", tenantId);
  const status = f.get("status");
  if (status) q = q.eq("status", status);
  if (isUuid(f.get("supplier_id"))) q = q.eq("supplier_id", f.get("supplier_id")!);
  if (isUuid(f.get("purchase_order_id"))) q = q.eq("purchase_order_id", f.get("purchase_order_id")!);
  const text = (f.get("q") ?? "").replace(/[,()%]/g, " ").trim();
  if (text) q = q.or(`ref.ilike.%${text}%,supplier_ref.ilike.%${text}%`);
  const { data, error, count } = await q.order("bill_date", { ascending: false }).order("created_at", { ascending: false }).range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const rows = (data ?? []) as { supplier_id: string; entry_id: string | null }[];
  const supIds = [...new Set(rows.map((r) => r.supplier_id))];
  const entryIds = rows.map((r) => r.entry_id).filter((x): x is string => !!x);
  const [{ data: sups }, { data: items }] = await Promise.all([
    supIds.length ? admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).in("id", supIds) : Promise.resolve({ data: [] }),
    entryIds.length ? admin.from("fin_open_items").select("entry_id, open_amount").eq("tenant_id", tenantId).eq("control", "ap").in("entry_id", entryIds) : Promise.resolve({ data: [] }),
  ]);
  const name = new Map(((sups ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  const open = new Map(((items ?? []) as { entry_id: string; open_amount: number }[]).map((i) => [i.entry_id, Math.abs(Number(i.open_amount))]));
  return NextResponse.json({
    rows: rows.map((r) => ({ ...r, supplier_name: name.get(r.supplier_id) ?? "", open_amount: r.entry_id ? open.get(r.entry_id) ?? 0 : null })),
    total: count ?? 0, page, size,
  });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("payables", "supplier_bills");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const body = await readJson(req);
  const parsed = await readBill(admin, tenantId, books!, body);
  if (!parsed.ok) return bad(parsed.error, parsed.status);
  const type = await billType(admin, tenantId, parsed.header.kind === "credit" ? "credit" : "bill", body.type_id);
  if (!type) return bad("Document type not found", 404);
  if (type.poRequired && !parsed.header.purchase_order_id) return bad("This document type needs a purchase order");
  const ref = await nextRef(admin, tenantId, type.prefix);
  if (!ref) return bad("Could not number the bill", 500);
  const source = parsed.header.purchase_order_id ? "purchase_order" : ["email", "goods_receipt"].includes(String(body.source_type)) ? String(body.source_type) : "direct";
  const custom = body.custom_data && typeof body.custom_data === "object" && !Array.isArray(body.custom_data)
    ? Object.fromEntries(Object.entries(body.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_"))) : {};
  const { data, error } = await admin.from("supplier_bills").insert({
    ...parsed.header, tenant_id: tenantId, ref, type_id: type.id, created_by: userId, source_type: source,
    source_id: source === "purchase_order" ? parsed.header.purchase_order_id : null, custom_data: custom,
  }).select("id, ref").single();
  if (error) return dbFailure(error, "This supplier invoice number is already entered");
  const lineErr = await replaceBillLines(admin, tenantId, data.id, parsed.lines);
  if (lineErr) {
    await admin.from("supplier_bills").delete().eq("tenant_id", tenantId).eq("id", data.id).eq("status", "draft");
    return dbFailure(lineErr);
  }
  await logChange(admin, {
    tenantId, objectType: "supplier_bills", objectId: data.id, objectLabel: data.ref, action: "create", actorId: userId, actorEmail: email,
    changes: [{ field: "supplier", from: null, to: parsed.supplierName }, { field: "total", from: null, to: parsed.header.total }],
  });
  return NextResponse.json({ id: data.id, ref: data.ref }, { status: 201 });
}
