import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, dbFailure, financeGuard, isDate, isUuid } from "@/lib/finance/server";
import { glDetail, monthRange, trialBalance } from "@/lib/finance/reports";
import { decimalsOf } from "@/lib/finance/money";
import { BUCKET_LABELS, ageing } from "@/lib/finance/openItems";
import { csvCell } from "@/lib/import/template";

// GET trial-balance | gl | ar-ageing (?as_of). ?from&to&cost_centre&project&entity&account&format=csv. Every CSV cell goes through csvCell.
export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  const ctx = await financeGuard("ledger", "fin_entries");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, books } = ctx;
  const f = new URL(req.url).searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const range = monthRange(today);
  const from = isDate(f.get("from")) ? f.get("from")! : range.from;
  const to = isDate(f.get("to")) ? f.get("to")! : range.to;
  const decimals = decimalsOf(books!.base_currency);
  const csv = f.get("format") === "csv";

  if (report === "trial-balance") {
    const { rows, error } = await trialBalance(admin, tenantId, { from, to, cost_centre_id: isUuid(f.get("cost_centre")) ? f.get("cost_centre") : null, project_id: isUuid(f.get("project")) ? f.get("project") : null, entity_id: f.get("entity") || null }, decimals);
    if (error) return dbFailure(error);
    if (csv) return csvResponse("trial-balance", ["Code", "Account", "Opening", "Debit", "Credit", "Closing"], rows.map((r) => [r.code, r.name, r.opening, r.debit, r.credit, r.closing]));
    return NextResponse.json({ from, to, rows, currency: books!.base_currency });
  }
  if (report === "gl") {
    const account = f.get("account");
    if (!isUuid(account)) return bad("Choose an account", 422);
    const { data: acc } = await admin.from("fin_accounts").select("id, code, name, type").eq("tenant_id", tenantId).eq("id", account).maybeSingle();
    if (!acc) return bad("Not found", 404);
    const page = Math.max(1, Number(f.get("page")) || 1);
    const gl = await glDetail(admin, tenantId, account, from, to, csv ? 1 : page, csv ? 10000 : 100, decimals);
    if (gl.error) return dbFailure(gl.error);
    if (csv) return csvResponse(`gl-${acc.code}`, ["Date", "Entry", "Source", "Description", "Debit", "Credit", "Balance"], gl.rows.map((r) => [r.entry_date, r.entry_ref, r.source_ref ?? r.source_type, r.description ?? "", r.debit, r.credit, r.balance]));
    return NextResponse.json({ from, to, account: acc, ...gl, currency: books!.base_currency });
  }
  if (report === "ar-ageing") {
    const asOf = isDate(f.get("as_of")) ? f.get("as_of")! : today;
    const r = await ageing(admin, tenantId, "ar", asOf, decimals);
    if (r.error) return dbFailure(r.error);
    if (csv) return csvResponse(`receivables-ageing-${asOf}`, ["Customer", ...BUCKET_LABELS, "Total"], r.rows.map((x) => [x.name, ...x.buckets, x.total]));
    return NextResponse.json({ as_of: asOf, rows: r.rows, totals: r.totals, currency: books!.base_currency });
  }
  return bad("Not found", 404);
}

function csvResponse(name: string, head: string[], rows: (string | number)[][]) {
  const body = [head, ...rows].map((r) => r.map((c) => csvCell(String(c))).join(",")).join("\r\n");
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` } });
}
