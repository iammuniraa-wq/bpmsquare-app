import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { bad, booksBlock, customOnly, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { loadBill, readBill, replaceBillLines } from "@/lib/finance/bills";

// GET one bill with its lines. PATCH a draft (header + lines replaced) or, once posted, custom fields only. DELETE a draft.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("payables", "supplier_bills");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const r = await loadBill(ctx.admin, ctx.tenantId, id);
  if (r.error) return dbFailure(r.error);
  if (!r.bill) return bad("Not found", 404);
  return NextResponse.json(r);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("payables", "supplier_bills");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const r = await loadBill(admin, tenantId, id);
  if (!r.bill) return bad("Not found", 404);
  const body = await readJson(req);
  const custom = customOnly(body);
  if (custom) {
    const next = { ...(r.bill.custom_data ?? {}), ...custom };
    const { error } = await admin.from("supplier_bills").update({ custom_data: next, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
    if (error) return dbFailure(error);
    await logChange(admin, { tenantId, objectType: "supplier_bills", objectId: id, objectLabel: r.bill.ref, action: "update", actorId: userId, actorEmail: email, changes: Object.keys(custom).map((k) => ({ field: k, from: null, to: custom[k] })) });
    return NextResponse.json({ ok: true });
  }
  if (r.bill.status !== "draft") return bad("Only a draft bill can be changed; a posted bill is reversed", 409);
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const parsed = await readBill(admin, tenantId, ctx.books!, body, r.bill);
  if (!parsed.ok) return bad(parsed.error, parsed.status);
  const { kind: _k, supplier_id: _s, purchase_order_id: _p, original_bill_id: _o, currency: _c, ...editable } = parsed.header;
  const { error } = await admin.from("supplier_bills").update({ ...editable, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id).eq("status", "draft");
  if (error) return dbFailure(error, "This supplier invoice number is already entered");
  const lineErr = await replaceBillLines(admin, tenantId, id, parsed.lines);
  if (lineErr) return dbFailure(lineErr);
  await logChange(admin, {
    tenantId, objectType: "supplier_bills", objectId: id, objectLabel: r.bill.ref, action: "update", actorId: userId, actorEmail: email,
    changes: diffForLog("supplier_bills", r.bill as unknown as Record<string, unknown>, editable as Record<string, unknown>),
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("payables", "supplier_bills");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: b } = await admin.from("supplier_bills").select("ref, status").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!b) return bad("Not found", 404);
  if ((b as { status: string }).status !== "draft") return bad("Only a draft bill can be deleted; a posted bill is reversed", 409);
  const { error } = await admin.from("supplier_bills").delete().eq("tenant_id", tenantId).eq("id", id).eq("status", "draft");
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "supplier_bills", objectId: id, objectLabel: (b as { ref: string }).ref, action: "delete", actorId: userId, actorEmail: email });
  return NextResponse.json({ ok: true });
}
