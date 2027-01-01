import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, dbFailure, financeGuard, isDate, isUuid } from "@/lib/finance/server";
import { fyStart, glDetail, monthRange, trialBalance, type TbFilter } from "@/lib/finance/reports";
import { buildBalanceSheet, buildPnl, yearEarlier, type StatementSection } from "@/lib/finance/statements";
import { sheetPdf } from "@/lib/finance/send";
import { decimalsOf } from "@/lib/finance/money";
import { BUCKET_LABELS, ageing } from "@/lib/finance/openItems";
import { csvCell } from "@/lib/import/template";
import { grniReport } from "@/lib/finance/grni";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET trial-balance | pnl | balance-sheet | gl | ar-ageing | ap-ageing (?as_of) | grni. ?from&to&cost_centre&project&entity&account&compare=1
// &format=csv|pdf. Every CSV cell goes through csvCell. The balance sheet is at `to`, from the start of its fiscal year.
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
  const pdf = f.get("format") === "pdf";
  const compare = f.get("compare") === "1";
  const dims: Omit<TbFilter, "from" | "to"> = {
    cost_centre_id: isUuid(f.get("cost_centre")) ? f.get("cost_centre") : null,
    project_id: isUuid(f.get("project")) ? f.get("project") : null,
    entity_id: f.get("entity") || null,
  };
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const paper = (title: string, ref: string, columns: string[], rows: (string | number)[][]) =>
    sheetPdf(admin, tenantId, { title, ref, facts: [["Currency", books!.base_currency]], columns, rows: rows.map((r) => r.map((c) => (typeof c === "number" ? fmt(c) : c))), signatures: [] });

  if (report === "trial-balance") {
    const { rows, error } = await trialBalance(admin, tenantId, { from, to, ...dims }, decimals);
    if (error) return dbFailure(error);
    const head = ["Code", "Account", "Opening", "Debit", "Credit", "Closing"];
    const body = rows.map((r) => [r.code, r.name, r.opening, r.debit, r.credit, r.closing]);
    if (csv) return csvResponse("trial-balance", head, body);
    if (pdf) return paper("Trial balance", `${from} to ${to}`, head, body);
    return NextResponse.json({ from, to, rows, currency: books!.base_currency });
  }
  if (report === "pnl" || report === "balance-sheet") {
    const isPnl = report === "pnl";
    const range = isPnl ? { from, to } : { from: fyStart(to, books!.fy_start_month), to };
    const priorRange = { from: yearEarlier(range.from), to: yearEarlier(range.to) };
    const [cur, prior] = await Promise.all([
      trialBalance(admin, tenantId, { ...range, ...dims }, decimals),
      compare ? trialBalance(admin, tenantId, { ...priorRange, ...dims }, decimals) : Promise.resolve(null),
    ]);
    if (cur.error) return dbFailure(cur.error);
    let built: ReturnType<typeof buildPnl> | ReturnType<typeof buildBalanceSheet>;
    let totals: [string, number, number | undefined][];
    if (isPnl) {
      const p = buildPnl(cur.rows, decimals, prior?.rows);
      built = p;
      totals = [["Gross profit", p.grossProfit, p.compareGross], ["Net profit", p.netProfit, p.compareNet]];
    } else {
      const b = buildBalanceSheet(cur.rows, decimals, prior?.rows);
      built = b;
      totals = [["Total assets", b.assets, b.compareAssets], ["Total liabilities and equity", b.liabilitiesAndEquity, b.compareLiabilitiesAndEquity]];
    }
    const lines = statementLines(built.sections, compare, totals);
    const head = compare ? ["Code", "Line", `${range.from} to ${range.to}`, `${priorRange.from} to ${priorRange.to}`] : ["Code", "Line", "Amount"];
    const name = isPnl ? "profit-and-loss" : "balance-sheet";
    if (csv) return csvResponse(`${name}-${range.to}`, head, lines);
    if (pdf) return paper(isPnl ? "Profit and loss" : "Balance sheet", isPnl ? `${range.from} to ${range.to}` : `at ${range.to}`, head, lines);
    return NextResponse.json({ ...range, prior: compare ? priorRange : null, ...built, currency: books!.base_currency });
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
  if (report === "ar-ageing" || report === "ap-ageing") {
    const ap = report === "ap-ageing";
    const asOf = isDate(f.get("as_of")) ? f.get("as_of")! : today;
    const r = await ageing(admin, tenantId, ap ? "ap" : "ar", asOf, decimals);
    if (r.error) return dbFailure(r.error);
    const head = [ap ? "Supplier" : "Customer", ...BUCKET_LABELS, "Total"];
    const body = r.rows.map((x) => [x.name, ...x.buckets, x.total]);
    const name = ap ? "payables-ageing" : "receivables-ageing";
    if (csv) return csvResponse(`${name}-${asOf}`, head, body);
    if (pdf) return paper(ap ? "Payables ageing" : "Receivables ageing", `at ${asOf}`, head, body);
    return NextResponse.json({ as_of: asOf, rows: r.rows, totals: r.totals, currency: books!.base_currency });
  }
  if (report === "grni") {
    const g = await grniReport(admin, tenantId, decimals);
    const head = ["Order", "Supplier", "Line", "Received", "Billed", "Not invoiced"];
    const body = g.rows.map((r) => [r.po_ref, r.supplier_name, r.description, r.received, r.billed, r.open]);
    if (csv) return csvResponse(`goods-not-invoiced-${today}`, head, body);
    if (pdf) return paper("Goods received not invoiced", `at ${today}`, head, body);
    return NextResponse.json({ ...g, currency: books!.base_currency });
  }
  return bad("Not found", 404);
}

/** Flat rows of a statement for CSV and PDF: a heading line per section, its accounts, its total, then the key totals. */
function statementLines(sections: StatementSection[], compare: boolean, totals: [string, number, number | undefined][]): (string | number)[][] {
  const out: (string | number)[][] = [];
  const row = (code: string, name: string, a: number | string, c?: number | string) => out.push(compare ? [code, name, a, c ?? ""] : [code, name, a]);
  for (const s of sections) {
    row("", s.label, "", "");
    for (const r of s.rows) row(r.code, r.name, r.amount, r.compare ?? 0);
    row("", `Total ${s.label.toLowerCase()}`, s.total, s.compare ?? 0);
  }
  for (const [label, a, c] of totals) row("", label, a, c ?? 0);
  return out;
}

function csvResponse(name: string, head: string[], rows: (string | number)[][]) {
  const body = [head, ...rows].map((r) => r.map((c) => csvCell(String(c))).join(",")).join("\r\n");
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` } });
}
