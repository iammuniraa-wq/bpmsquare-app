import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { logChange } from "@/lib/changeLog";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { nameKey, readImportBody, summarise } from "@/lib/import/server";
import { FIN_JOURNALS_SPEC } from "@/lib/import/financeSchema";
import type { RowOutcome } from "@/lib/import/types";
import { codeMaps, financeDw } from "@/lib/finance/dw";
import { nextRef } from "@/lib/finance/server";
import { cleanJournal, replaceLines, tenantEntities } from "@/lib/finance/journalServer";

// Rows with the same journal number make one draft journal; approval then applies as on screen (design 14.4).
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_journals", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_journals");
  if (gate) return gate;
  const { admin, userId, email, books } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const { accounts, costCentres } = await codeMaps(ctx);
  const entities = await tenantEntities(admin, tenantId);

  const outcomes: RowOutcome[] = [];
  const groups = new Map<string, { rows: number[]; date: string; description: string | null; lines: Record<string, unknown>[]; error?: string }>();
  for (const { rowNum, values } of rows) {
    const validated = validateRow(FIN_JOURNALS_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const key = v.journal_no.trim();
    const g = groups.get(key) ?? { rows: [], date: v.journal_date, description: v.description || null, lines: [] };
    groups.set(key, g);
    g.rows.push(rowNum);
    const acc = accounts.get(nameKey(v.account_code));
    const cc = v.cost_centre ? costCentres.get(nameKey(v.cost_centre)) : null;
    if (!acc) g.error ??= `Row ${rowNum}: account "${v.account_code}" not found`;
    else if (acc.control === "ar" || acc.control === "ap") g.error ??= `Row ${rowNum}: account ${acc.code} needs a customer or supplier; enter this journal on screen`;
    else if (v.cost_centre && !cc) g.error ??= `Row ${rowNum}: cost centre "${v.cost_centre}" not found`;
    else if (v.journal_date !== g.date) g.error ??= `Row ${rowNum}: one journal has one date`;
    else g.lines.push({ account_id: acc.id, debit: Number(v.debit) || 0, credit: Number(v.credit) || 0, description: v.line_description || null, cost_centre_id: cc?.id ?? null });
  }

  for (const [no, g] of groups) {
    const fail = (reason: string) => g.rows.forEach((rowNum) => outcomes.push({ rowNum, status: "failed", reason }));
    if (g.error) { fail(g.error); continue; }
    const parsed = await cleanJournal(admin, tenantId, books!, { journal_date: g.date, description: g.description, lines: g.lines }, entities);
    if (!parsed.ok) { fail(`Journal ${no}: ${parsed.error}`); continue; }
    const ref = await nextRef(admin, tenantId, "JV");
    if (!ref) { fail("Could not number the journal"); continue; }
    const { data, error } = await admin.from("fin_journals").insert({
      ...parsed.header, tenant_id: tenantId, ref, currency: books!.base_currency, created_by: userId, source_type: "import",
    }).select("id, ref").single();
    if (error || !data) { fail(error?.message ?? "Not saved"); continue; }
    const lineErr = await replaceLines(admin, tenantId, data.id, parsed.lines);
    if (lineErr) {
      await admin.from("fin_journals").delete().eq("tenant_id", tenantId).eq("id", data.id);
      fail(lineErr.message ?? "Lines not saved");
      continue;
    }
    await logChange(admin, { tenantId, objectType: "fin_journals", objectId: data.id, objectLabel: data.ref, action: "create", actorId: userId, actorEmail: email });
    g.rows.forEach((rowNum) => outcomes.push({ rowNum, status: "inserted" }));
  }
  return NextResponse.json(summarise(outcomes));
}
