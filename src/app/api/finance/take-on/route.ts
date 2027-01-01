import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, readJson } from "@/lib/finance/server";
import { openInvoicesBeforeGoLive } from "@/lib/finance/takeOn";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { decimalsOf, roundTo } from "@/lib/finance/money";

// GET -- what "Bring in what is open" would bring (count and total). POST { what: "invoices" } -- do it (admin). A second run
// adds nothing: an invoice with an open item is skipped.
export async function GET() {
  const ctx = await financeGuard("settings", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const fin = await invoiceFinance(ctx.admin, ctx.tenantId);
  const d = decimalsOf(ctx.books!.base_currency);
  const items = await openInvoicesBeforeGoLive(ctx.admin, ctx.tenantId, ctx.books!.go_live_date, fin.vat, d);
  return NextResponse.json({ invoices: items.length, total: roundTo(items.reduce((s, i) => s + i.amount, 0), d) });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("settings", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const b = await readJson(req);
  if (b.what !== "invoices") return bad("Stock comes in with the stock slice", 400);
  const fin = await invoiceFinance(admin, tenantId);
  const items = await openInvoicesBeforeGoLive(admin, tenantId, books!.go_live_date, fin.vat, decimalsOf(books!.base_currency));
  if (items.length === 0) return NextResponse.json({ invoices: 0 });
  const { data, error } = await admin.rpc("fin_takeon_invoices", { p_tenant: tenantId, p_items: items.map(({ ref: _r, ...i }) => i), p_user: userId });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: tenantId, objectLabel: "Open invoices brought in", action: "update", actorId: userId, actorEmail: email, changes: [{ field: "invoices", from: null, to: data }] });
  return NextResponse.json({ invoices: data });
}
