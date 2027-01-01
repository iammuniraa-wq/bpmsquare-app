import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, dbFailure, financeGuard, isDate, isUuid } from "@/lib/finance/server";
import { ageing, openItemsOf } from "@/lib/finance/openItems";
import { decimalsOf } from "@/lib/finance/money";

// GET ?party_id -- one customer's open items (all=1 also settled); without party_id -- the ageing by customer as of ?as_of.
// control=ap -- the same for suppliers (Payables).
export async function GET(req: NextRequest) {
  const f = new URL(req.url).searchParams;
  const control = f.get("control") === "ap" ? "ap" : "ar";
  const ctx = await financeGuard(control === "ap" ? "payables" : "receivables", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, books } = ctx;
  const party = f.get("party_id");
  if (party) {
    if (!isUuid(party)) return bad("Not found", 404);
    const { data: acc } = await admin.from(control === "ap" ? "suppliers" : "accounts").select("id, name").eq("tenant_id", tenantId).eq("id", party).maybeSingle();
    if (!acc) return bad("Not found", 404);
    return NextResponse.json({ party: acc, rows: await openItemsOf(admin, tenantId, control, party, f.get("all") === "1") });
  }
  const asOf = isDate(f.get("as_of")) ? f.get("as_of")! : new Date().toISOString().slice(0, 10);
  const r = await ageing(admin, tenantId, control, asOf, decimalsOf(books!.base_currency));
  if (r.error) return dbFailure(r.error);
  return NextResponse.json({ as_of: asOf, rows: r.rows, totals: r.totals, currency: books!.base_currency });
}
