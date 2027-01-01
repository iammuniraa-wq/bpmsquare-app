import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isDate, readJson } from "@/lib/finance/server";
import { parseFnError } from "@/lib/finance/errors";
import { settlementLines, vatReturnView } from "@/lib/finance/vat/returns";
import { monthRange } from "@/lib/finance/reports";
import { sheetPdf } from "@/lib/finance/send";
import { decimalsOf } from "@/lib/finance/money";
import { csvCell } from "@/lib/import/template";
import { isSchemaPending } from "@/lib/marketing/pending";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET ?from&to[&format=csv|pdf] -- the VAT return boxes for the period and the returns already filed. POST { from, to } --
// a controller files it: the figures are stored and the settlement posted; a period already filed is refused (FN012).
// Box layouts: to check against current ZATCA/FTA forms before release (src/lib/finance/vat/layouts.ts).
export async function GET(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_vat_returns");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const f = new URL(req.url).searchParams;
  const m = monthRange(new Date().toISOString().slice(0, 10));
  const from = isDate(f.get("from")) ? f.get("from")! : m.from;
  const to = isDate(f.get("to")) ? f.get("to")! : m.to;
  let view;
  try {
    view = await vatReturnView(ctx.admin, ctx.tenantId, ctx.books!, from, to);
  } catch (e) {
    console.error("[finance] VAT return", e instanceof Error ? e.message : e);
    return NextResponse.json({ view: null, error: "Could not build the return" });
  }
  if (!view) return NextResponse.json({ view: null, noVat: true });
  const rows = view.figures.sections.flatMap((s) => s.boxes.map((b) => [s.label, b.id, b.label, b.taxable, b.vat, b.manual ? "enter by hand" : ""] as (string | number)[]));
  const head = ["Section", "Box", "Description", "Amount", "VAT", "Note"];
  const tail: (string | number)[][] = [["", "", "Output VAT", "", view.figures.outputVat, ""], ["", "", "Reverse charge VAT", "", view.figures.reverseChargeVat, ""], ["", "", "Input VAT", "", view.figures.inputVat, ""], ["", "", "Net VAT due", "", view.figures.net, ""]];
  if (f.get("format") === "csv") {
    const text = [head, ...rows, ...tail].map((r) => r.map((c) => csvCell(String(c))).join(",")).join("\r\n");
    return new NextResponse(`\uFEFF${text}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="vat-return-${from}-${to}.csv"` } });
  }
  if (f.get("format") === "pdf") {
    const d = decimalsOf(ctx.books!.base_currency);
    const fmt = (n: string | number) => (typeof n === "number" ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : n);
    return sheetPdf(ctx.admin, ctx.tenantId, { title: "VAT return", ref: `${from} to ${to}`, facts: [["Currency", ctx.books!.base_currency], ["Note", view.note]], columns: head, rows: [...rows, ...tail].map((r) => r.map(fmt)), signatures: [] });
  }
  return NextResponse.json({ view, controller: ctx.controller });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_vat_returns");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  if (!ctx.controller) return bad("Only a finance controller can file a return", 403);
  const b = await readJson(req);
  if (!isDate(b.from) || !isDate(b.to) || b.to < b.from) return bad("Choose the period of the return", 422);
  const view = await vatReturnView(ctx.admin, ctx.tenantId, ctx.books!, b.from, b.to);
  if (!view) return bad("This workspace has no VAT", 409);
  const built = await settlementLines(ctx.admin, ctx.tenantId, ctx.books!, view.figures);
  if ("error" in built) return bad(built.error, 422);
  const { data: id, error } = await ctx.admin.rpc("fin_file_vat_return", {
    p_tenant: ctx.tenantId, p_from: b.from, p_to: b.to, p_scheme: view.scheme, p_figures: view.figures, p_lines: built.lines, p_user: ctx.userId,
  });
  if (error) {
    const fn = parseFnError(error);
    if (fn) return bad(fn.message, fn.status);
    return isSchemaPending(error) ? bad("A database update is needed", 409) : dbFailure(error);
  }
  await logChange(ctx.admin, { tenantId: ctx.tenantId, objectType: "fin_vat_returns", objectId: String(id), objectLabel: `VAT ${b.from} to ${b.to}`, action: "create", actorId: ctx.userId, actorEmail: ctx.email, changes: [{ field: "net VAT", from: null, to: String(view.figures.net) }] });
  return NextResponse.json({ id, net: view.figures.net });
}
