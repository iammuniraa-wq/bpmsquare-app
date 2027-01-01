import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isDate, isUuid, nextRef, readJson } from "@/lib/finance/server";
import { BILL_COLS, LINE_COLS, billType, postBill, replaceBillLines, type BillLineRow, type BillRow } from "@/lib/finance/bills";

// POST post { note? } -- posts a draft (a mismatch needs a controller and a reason). POST reverse { date, note } -- posts the
// mirror entry (controllers). POST credit -- a draft supplier credit copying the bill's lines, to edit before posting.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await financeGuard("payables", "supplier_bills");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, controller, books } = ctx;
  const { id, action } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const body = await readJson(req);

  if (action === "post") {
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null;
    const r = await postBill(admin, tenantId, books!, id, userId, email, { controller, note });
    if (!r.ok) return bad(r.error, r.status);
    return NextResponse.json({ ok: true, entry_id: r.entryId });
  }
  const { data: b } = await admin.from("supplier_bills").select(BILL_COLS).eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!b) return bad("Not found", 404);
  const bill = b as unknown as BillRow;

  if (action === "reverse") {
    if (!controller) return bad("Only a finance controller can reverse a bill", 403);
    const note = String(body.note ?? "").trim().slice(0, 300);
    if (!note) return bad("Say why it is reversed");
    const date = isDate(body.date) ? body.date : new Date().toISOString().slice(0, 10);
    const { error } = await admin.rpc("fin_reverse_bill", { p_tenant: tenantId, p_bill_id: id, p_date: date, p_user: userId, p_note: note });
    if (error) return dbFailure(error);
    await logChange(admin, { tenantId, objectType: "supplier_bills", objectId: id, objectLabel: bill.ref, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "status", from: "posted", to: "reversed" }, { field: "reason", from: null, to: note }] });
    return NextResponse.json({ ok: true });
  }
  if (action === "credit") {
    if (bill.kind !== "bill" || bill.status !== "posted") return bad("A credit is made from a posted bill", 409);
    const { data: ls } = await admin.from("supplier_bill_lines").select(LINE_COLS).eq("tenant_id", tenantId).eq("bill_id", id).order("line_no");
    const type = await billType(admin, tenantId, "credit", null);
    const ref = await nextRef(admin, tenantId, type?.prefix ?? "SCN");
    if (!ref) return bad("Could not number the credit", 500);
    const { data, error } = await admin.from("supplier_bills").insert({
      tenant_id: tenantId, ref, type_id: type?.id ?? null, kind: "credit", supplier_id: bill.supplier_id, bill_date: new Date().toISOString().slice(0, 10), purchase_order_id: bill.purchase_order_id,
      original_bill_id: bill.id, entity_id: bill.entity_id, currency: bill.currency, vat_treatment: bill.vat_treatment, net: bill.net, vat: bill.vat, total: bill.total,
      created_by: userId, source_type: "direct",
    }).select("id, ref").single();
    if (error) return dbFailure(error);
    const lineErr = await replaceBillLines(admin, tenantId, data.id, ((ls ?? []) as unknown as BillLineRow[]).map(({ id: _i, received_cost: _r, match: _m, ...l }) => ({ ...l, match: "none" })));
    if (lineErr) return dbFailure(lineErr);
    await logChange(admin, { tenantId, objectType: "supplier_bills", objectId: data.id, objectLabel: data.ref, action: "create", actorId: userId, actorEmail: email, changes: [{ field: "credit for", from: null, to: bill.ref }] });
    return NextResponse.json({ id: data.id, ref: data.ref }, { status: 201 });
  }
  return bad("Not found", 404);
}
