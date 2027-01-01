import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isDate, isUuid, paymentArea, readJson } from "@/lib/finance/server";
import { receiptSheet } from "@/lib/finance/documents";
import { emailSheet, sheetPdf } from "@/lib/finance/send";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET pdf -- the receipt or payment voucher (a supplier's payment advice). POST email { email? } -- send it to the customer or
// supplier. POST reverse -- undoes every allocation of
// the receipt and posts the mirror entry (finance controllers only).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  const ctx = await financeGuard(["receivables", "payables"], "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  if (action !== "pdf" || !isUuid(id)) return bad("Not found", 404);
  const sheet = await receiptSheet(ctx.admin, ctx.tenantId, id);
  if (!sheet || !ctx.areas.includes(paymentArea(sheet.direction))) return bad("Not found", 404);
  const { partyId: _p, direction: _d, ...rest } = sheet;
  return sheetPdf(ctx.admin, ctx.tenantId, rest);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  const ctx = await financeGuard(["receivables", "payables"], "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email } = ctx;
  if (action === "email") {
    if (!isUuid(id)) return bad("Not found", 404);
    const sheet = await receiptSheet(admin, tenantId, id);
    if (!sheet || !ctx.areas.includes(paymentArea(sheet.direction))) return bad("Not found", 404);
    const { partyId, direction, ...rest } = sheet;
    const body = await readJson(req);
    return emailSheet(admin, {
      tenantId, userId, email, accountId: partyId, partyType: direction === "out" ? "supplier" : "account", typed: body.email, sheet: rest, subject: `${rest.title} ${rest.ref}`,
      text: `Please find attached our ${rest.title.toLowerCase()} ${rest.ref}.`, objectType: "fin_payments", objectId: id, objectLabel: rest.ref,
    });
  }
  if (action !== "reverse") return bad("Not found", 404);
  if (!ctx.controller) return bad("Only a finance controller can reverse a payment", 403);
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: p } = await admin.from("fin_payments").select("ref, status, direction").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!p || !ctx.areas.includes(paymentArea((p as { direction: string }).direction))) return bad("Not found", 404);
  const body = await readJson(req);
  const note = typeof body.note === "string" ? body.note.slice(0, 300) : null;
  const { error } = await admin.rpc("fin_reverse_payment", { p_tenant: tenantId, p_payment_id: id, p_date: isDate(body.date) ? body.date : new Date().toISOString().slice(0, 10), p_user: userId, p_note: note });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_payments", objectId: id, objectLabel: (p as { ref: string }).ref, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "status", from: "posted", to: "reversed" }] });
  return NextResponse.json({ ok: true });
}
