import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters } from "@/lib/import/exportServer";
import { SUPPLIER_BILLS_SPEC } from "@/lib/import/financeSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";
import { isSchemaPending } from "@/lib/marketing/pending";

// One row per bill line, in the import's shape, with the bill's real id (design 14.4). Update is excluded: a draft is edited on
// its own screen and a posted bill is reversed or credited.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("supplier_bills", false, "payables");
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "supplier_bills");
  if (gate) return gate;
  const { admin } = ctx;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const { data, error } = await admin.from("supplier_bills").select("id, ref, supplier_id, supplier_ref, bill_date, due_date, status, total, custom_data")
    .eq("tenant_id", tenantId).order("bill_date", { ascending: false }).limit(5000);
  if (error) return isSchemaPending(error) ? NextResponse.json({ rows: [] } satisfies ExportResponse) : NextResponse.json({ error: error.message }, { status: 500 });
  const bills = (data ?? []) as { id: string; ref: string; supplier_id: string; supplier_ref: string | null; bill_date: string; due_date: string | null; status: string; total: number; custom_data: Record<string, unknown> | null }[];
  const ids = bills.map((b) => b.id);
  const [{ data: lines }, { data: sups }, { data: accs }, { data: ccs }] = await Promise.all([
    ids.length ? admin.from("supplier_bill_lines").select("bill_id, line_no, description, qty, rate, vat_category, expense_account_id, cost_centre_id").eq("tenant_id", tenantId).in("bill_id", ids).order("line_no").limit(50000) : Promise.resolve({ data: [] }),
    admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).in("id", [...new Set(bills.map((b) => b.supplier_id))].slice(0, 5000)),
    admin.from("fin_accounts").select("id, code").eq("tenant_id", tenantId),
    admin.from("fin_cost_centres").select("id, code").eq("tenant_id", tenantId),
  ]);
  const sup = new Map(((sups ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  const code = new Map([...((accs ?? []) as { id: string; code: string }[]), ...((ccs ?? []) as { id: string; code: string }[])].map((a) => [a.id, a.code]));
  const byBill = new Map<string, { line_no: number; description: string; qty: number; rate: number; vat_category: string; expense_account_id: string | null; cost_centre_id: string | null }[]>();
  for (const l of (lines ?? []) as { bill_id: string; line_no: number; description: string; qty: number; rate: number; vat_category: string; expense_account_id: string | null; cost_centre_id: string | null }[]) {
    byBill.set(l.bill_id, [...(byBill.get(l.bill_id) ?? []), l]);
  }
  const rows = bills.flatMap((b) => (byBill.get(b.id) ?? [null]).map((l) => ({
    id: b.id, bill_no: b.ref, ref: b.ref, supplier_name: sup.get(b.supplier_id) ?? "", supplier_ref: b.supplier_ref ?? "", bill_date: b.bill_date, due_date: b.due_date ?? "",
    description: l?.description ?? "", account_code: l?.expense_account_id ? code.get(l.expense_account_id) ?? "" : "", qty: l ? String(l.qty) : "", rate: l ? String(l.rate) : "",
    vat_category: l?.vat_category ?? "", cost_centre: l?.cost_centre_id ? code.get(l.cost_centre_id) ?? "" : "", status: b.status, total: String(b.total),
    ...Object.fromEntries(Object.entries(b.custom_data ?? {}).filter(([k]) => k.startsWith("cf_")).map(([k, v]) => [k, v == null ? "" : String(v)])),
  })));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(SUPPLIER_BILLS_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
