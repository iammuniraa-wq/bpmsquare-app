import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, readJson } from "@/lib/finance/server";
import { openInvoicesBeforeGoLive } from "@/lib/finance/takeOn";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { decimalsOf, roundTo } from "@/lib/finance/money";
import { parseFnError } from "@/lib/finance/errors";
import type { SupabaseClient } from "@supabase/supabase-js";

// GET -- what "Bring in what is open" would bring (count and total of open invoices; the opening stock gap). POST
// { what: "invoices" | "stock" } -- do it (admin). A second run adds nothing: an invoice with an open item is skipped, and
// opening stock is refused once it is in (fin_takeon_stock).
export async function GET() {
  const ctx = await financeGuard("settings", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const fin = await invoiceFinance(ctx.admin, ctx.tenantId);
  const d = decimalsOf(ctx.books!.base_currency);
  const [items, stock] = await Promise.all([
    openInvoicesBeforeGoLive(ctx.admin, ctx.tenantId, ctx.books!.go_live_date, fin.vat, d),
    stockGap(ctx.admin, ctx.tenantId),
  ]);
  return NextResponse.json({ invoices: items.length, total: roundTo(items.reduce((s, i) => s + i.amount, 0), d), stock });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("settings", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const b = await readJson(req);
  if (b.what === "stock") return takeOnStock(ctx);
  if (b.what !== "invoices") return bad("Say what to bring in", 400);
  const fin = await invoiceFinance(admin, tenantId);
  const items = await openInvoicesBeforeGoLive(admin, tenantId, books!.go_live_date, fin.vat, decimalsOf(books!.base_currency));
  if (items.length === 0) return NextResponse.json({ invoices: 0 });
  const { data, error } = await admin.rpc("fin_takeon_invoices", { p_tenant: tenantId, p_items: items.map(({ ref: _r, ...i }) => i), p_user: userId });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: tenantId, objectLabel: "Open invoices brought in", action: "update", actorId: userId, actorEmail: email, changes: [{ field: "invoices", from: null, to: data }] });
  return NextResponse.json({ invoices: data });
}

type StockGap = { logistics: boolean; stock: number; ledger: number; done: boolean; waiting: number; gap: number };

async function stockGap(admin: SupabaseClient, tenantId: string): Promise<StockGap | null> {
  const { data, error } = await admin.rpc("fin_stock_gap", { p_tenant: tenantId });
  if (error || !data) return null;
  const g = data as Omit<StockGap, "gap">;
  return { ...g, gap: roundTo(Number(g.stock) - Number(g.ledger), 2) };
}

// Opening stock (design 8.5): Dr Inventory / Cr Opening balance equity for the value on hand the ledger does not hold yet.
async function takeOnStock(ctx: Exclude<Awaited<ReturnType<typeof financeGuard>>, NextResponse>) {
  const { admin, tenantId, userId, email } = ctx;
  const g = await stockGap(admin, tenantId);
  if (!g) return bad("A database update is needed", 409);
  if (!g.logistics) return bad("This workspace keeps no stock here", 409);
  if (g.done) return bad("Opening stock was already brought in", 409);
  if (g.waiting > 0) return bad("Stock documents are waiting to post; post or fix them first", 409);
  if (g.gap === 0) return NextResponse.json({ value: 0 });
  const { data: roles } = await admin.from("fin_account_roles").select("role, account_id").eq("tenant_id", tenantId).in("role", ["inventory", "opening_equity"]);
  const acc = Object.fromEntries(((roles ?? []) as { role: string; account_id: string }[]).map((r) => [r.role, r.account_id]));
  if (!acc.inventory || !acc.opening_equity) return bad("Set the default accounts for inventory and opening balance equity first", 409);
  const v = Math.abs(g.gap);
  const inFirst = g.gap > 0;
  const lines = [
    { line_no: 1, account_id: acc.inventory, debit: inFirst ? v : 0, credit: inFirst ? 0 : v, description: "Stock on hand at go-live" },
    { line_no: 2, account_id: acc.opening_equity, debit: inFirst ? 0 : v, credit: inFirst ? v : 0, description: "Stock on hand at go-live" },
  ];
  const { data, error } = await admin.rpc("fin_takeon_stock", { p_tenant: tenantId, p_lines: lines, p_value: g.gap, p_user: userId });
  if (error) {
    const fn = parseFnError(error);
    return fn ? bad(fn.message, fn.status) : dbFailure(error);
  }
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: tenantId, objectLabel: "Opening stock brought in", action: "update", actorId: userId, actorEmail: email, changes: [{ field: "stock", from: null, to: g.gap }] });
  return NextResponse.json({ value: g.gap, entry_id: data });
}
