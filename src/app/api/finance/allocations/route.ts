import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isDate, isUuid, readJson } from "@/lib/finance/server";
import { decimalsOf, roundTo } from "@/lib/finance/money";

// POST { debit_item_id, credit_item_id, amount, date } -- settle a customer's invoice (or a supplier's bill) with money on
// account or a credit. Receivables items need the Receivables area, payables items the Payables area.
export async function POST(req: NextRequest) {
  const ctx = await financeGuard(["receivables", "payables"], "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const b = await readJson(req);
  const amount = roundTo(Number(b.amount), decimalsOf(books!.base_currency));
  if (!isUuid(b.debit_item_id) || !isUuid(b.credit_item_id)) return bad("Choose the two items", 422);
  if (!Number.isFinite(amount) || amount <= 0) return bad("The amount must be more than zero", 422);
  const { data: items } = await admin.from("fin_open_items").select("id, doc_ref, control").eq("tenant_id", tenantId).in("id", [b.debit_item_id, b.credit_item_id]);
  const rows = (items ?? []) as { id: string; doc_ref: string; control: string }[];
  if (rows.length !== 2) return bad("Not found", 404);
  if (!rows.every((r) => ctx.areas.includes(r.control === "ap" ? "payables" : "receivables"))) return bad("Not found", 404);
  const { data, error } = await admin.rpc("fin_allocate", { p_tenant: tenantId, p_debit_item: b.debit_item_id, p_credit_item: b.credit_item_id, p_amount: amount, p_date: isDate(b.date) ? b.date : new Date().toISOString().slice(0, 10), p_user: userId, p_fx: null });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_allocations", objectId: data as string, objectLabel: rows.map((r) => r.doc_ref).join(" / "), action: "create", actorId: userId, actorEmail: email, changes: [{ field: "amount", from: null, to: amount }] });
  return NextResponse.json({ id: data }, { status: 201 });
}
