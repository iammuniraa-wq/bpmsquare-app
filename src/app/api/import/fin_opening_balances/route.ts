import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { logChange } from "@/lib/changeLog";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { nameKey, readImportBody, summarise } from "@/lib/import/server";
import { FIN_OPENING_BALANCES_SPEC } from "@/lib/import/financeSchema";
import type { RowOutcome } from "@/lib/import/types";
import { codeMaps, financeDw } from "@/lib/finance/dw";
import { decimalsOf, money, roundTo } from "@/lib/finance/money";
import { parseFnError } from "@/lib/finance/errors";

// One opening entry for the whole file, dated the day before go-live (design 14.4). All rows post together or none do.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_opening_balances", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_opening_balances");
  if (gate) return gate;
  const { admin, userId, email, books } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });

  const { data: earlier } = await admin.from("fin_entries").select("id, ref").eq("tenant_id", tenantId).eq("source_type", "opening").eq("event", "opening.import").is("reversed_by_id", null).limit(1);
  const failAll = (reason: string) => NextResponse.json(summarise(rows.map((r) => ({ rowNum: r.rowNum, status: "failed" as const, reason }))));
  if ((earlier ?? []).length) return failAll(`Opening balances were loaded already (${(earlier![0] as { ref: string }).ref}). Reverse that entry first.`);

  const decimals = decimalsOf(books!.base_currency);
  const { accounts, costCentres } = await codeMaps(ctx);
  const outcomes: RowOutcome[] = [];
  const lines: Record<string, unknown>[] = [];
  for (const { rowNum, values } of rows) {
    const validated = validateRow(FIN_OPENING_BALANCES_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const acc = accounts.get(nameKey(v.account_code));
    if (!acc || acc.is_heading || !acc.active) { outcomes.push({ rowNum, status: "failed", reason: `Account "${v.account_code}" not found, inactive or a heading` }); continue; }
    if (acc.control === "ar" || acc.control === "ap") { outcomes.push({ rowNum, status: "failed", reason: `Account ${acc.code} is loaded with open customer or supplier items` }); continue; }
    const cc = v.cost_centre ? costCentres.get(nameKey(v.cost_centre)) : null;
    if (v.cost_centre && !cc) { outcomes.push({ rowNum, status: "failed", reason: `Cost centre "${v.cost_centre}" not found` }); continue; }
    const debit = roundTo(Number(v.debit) || 0, decimals);
    const credit = roundTo(Number(v.credit) || 0, decimals);
    if (debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) { outcomes.push({ rowNum, status: "failed", reason: "Enter a debit or a credit above zero" }); continue; }
    lines.push({ line_no: lines.length + 1, account_id: acc.id, debit, credit, amount_cur: debit - credit, description: v.description || null, cost_centre_id: cc?.id ?? null });
    outcomes.push({ rowNum, status: "inserted" });
  }
  if (outcomes.some((o) => o.status === "failed")) {
    return NextResponse.json(summarise(outcomes.map((o) => (o.status === "inserted" ? { ...o, status: "skipped" as const, reason: "Nothing posted: fix the failed rows" } : o))));
  }
  const dr = roundTo(lines.reduce((s, l) => s + Number(l.debit), 0), decimals);
  const cr = roundTo(lines.reduce((s, l) => s + Number(l.credit), 0), decimals);
  if (dr !== cr) return failAll(`Debits and credits differ by ${money(dr - cr, books!.base_currency)}. Add a line on Opening balance equity (3900) for the difference.`);

  const day = new Date(`${books!.go_live_date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  const { data, error } = await admin.rpc("fin_post", {
    p_tenant: tenantId,
    p_header: { entry_date: day.toISOString().slice(0, 10), source_type: "opening", event: "opening.import", description: "Opening balances", via: "import", posted_by: userId, controller: true },
    p_lines: lines, p_items: [], p_tax: [],
  });
  if (error) return failAll(parseFnError(error)?.message ?? error.message);
  await logChange(admin, { tenantId, objectType: "fin_entries", objectId: String(data), objectLabel: "Opening balances", action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json(summarise(outcomes));
}
