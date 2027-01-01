import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { logChange } from "@/lib/changeLog";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { collectCustomData, fetchAllRows, nameKey, readImportBody, summarise } from "@/lib/import/server";
import { SUPPLIER_BILLS_SPEC } from "@/lib/import/financeSchema";
import type { RowOutcome } from "@/lib/import/types";
import { codeMaps, financeDw } from "@/lib/finance/dw";
import { nextRef } from "@/lib/finance/server";
import { billType, readBill, replaceBillLines } from "@/lib/finance/bills";

// Rows with the same bill number make one draft bill with expense lines (design 14.4). Bills against a purchase order are
// made from the order on screen, where the match is shown; a file cannot say which receipt a line belongs to.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("supplier_bills", true, "payables", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "supplier_bills");
  if (gate) return gate;
  const { admin, userId, email, books } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const { accounts, costCentres } = await codeMaps(ctx);
  const suppliers = new Map((await fetchAllRows<{ id: string; name: string }>(admin, "suppliers", "id, name", tenantId)).map((s) => [nameKey(s.name), s.id]));

  const type = await billType(admin, tenantId, "bill", null);
  if (type?.poRequired) return NextResponse.json({ error: "Bills need a purchase order in this workspace; make them from the order" }, { status: 409 });
  const outcomes: RowOutcome[] = [];
  type G = { rows: number[]; supplier: string; supplier_ref: string | null; bill_date: string; due_date: string | null; lines: Record<string, unknown>[]; custom: Record<string, unknown>; error?: string };
  const groups = new Map<string, G>();
  for (const { rowNum, values } of rows) {
    const validated = validateRow(SUPPLIER_BILLS_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const key = v.bill_no.trim();
    const sup = suppliers.get(nameKey(v.supplier_name));
    const g = groups.get(key) ?? { rows: [], supplier: sup ?? "", supplier_ref: v.supplier_ref || null, bill_date: v.bill_date, due_date: v.due_date || null, lines: [], custom: collectCustomData(values) ?? {} };
    groups.set(key, g);
    g.rows.push(rowNum);
    const acc = accounts.get(nameKey(v.account_code));
    const cc = v.cost_centre ? costCentres.get(nameKey(v.cost_centre)) : null;
    if (!sup) g.error ??= `Row ${rowNum}: supplier "${v.supplier_name}" not found`;
    else if (sup !== g.supplier) g.error ??= `Row ${rowNum}: one bill has one supplier`;
    else if (!acc) g.error ??= `Row ${rowNum}: account "${v.account_code}" not found`;
    else if (v.cost_centre && !cc) g.error ??= `Row ${rowNum}: cost centre "${v.cost_centre}" not found`;
    else if (v.bill_date !== g.bill_date) g.error ??= `Row ${rowNum}: one bill has one date`;
    else g.lines.push({ description: v.description, qty: v.qty ? Number(v.qty) : 1, rate: Number(v.rate), vat_category: v.vat_category || "S", expense_account_id: acc.id, cost_centre_id: cc?.id ?? null });
  }

  for (const [no, g] of groups) {
    const fail = (reason: string) => g.rows.forEach((rowNum) => outcomes.push({ rowNum, status: "failed", reason }));
    if (g.error) { fail(g.error); continue; }
    const parsed = await readBill(admin, tenantId, books!, { supplier_id: g.supplier, supplier_ref: g.supplier_ref, bill_date: g.bill_date, due_date: g.due_date, lines: g.lines });
    if (!parsed.ok) { fail(`Bill ${no}: ${parsed.error}`); continue; }
    const ref = await nextRef(admin, tenantId, type?.prefix ?? "BILL");
    if (!ref) { fail("Could not number the bill"); continue; }
    const { data, error } = await admin.from("supplier_bills").insert({
      ...parsed.header, tenant_id: tenantId, ref, type_id: type?.id ?? null, created_by: userId, source_type: "direct", custom_data: g.custom,
    }).select("id, ref").single();
    if (error || !data) { fail(error?.code === "23505" ? "This supplier invoice number is already entered" : error?.message ?? "Not saved"); continue; }
    const lineErr = await replaceBillLines(admin, tenantId, data.id, parsed.lines);
    if (lineErr) {
      await admin.from("supplier_bills").delete().eq("tenant_id", tenantId).eq("id", data.id).eq("status", "draft");
      fail(lineErr.message); continue;
    }
    await logChange(admin, { tenantId, objectType: "supplier_bills", objectId: data.id, objectLabel: data.ref, action: "create", actorId: userId, actorEmail: email, changes: [{ field: "via", from: null, to: "Data Workbench" }] });
    g.rows.forEach((rowNum) => outcomes.push({ rowNum, status: "inserted" }));
  }
  return NextResponse.json(summarise(outcomes));
}
