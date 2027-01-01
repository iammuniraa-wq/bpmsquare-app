import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters } from "@/lib/import/exportServer";
import { FIN_PAYMENTS_SPEC } from "@/lib/import/financeSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";
import { isSchemaPending } from "@/lib/marketing/pending";

// Export only (design 14.4): import is excluded because a payment is posted with its allocations in one step, update
// because a posted payment is reversed, never edited. The id column is the payment's own.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_payments", false);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_payments");
  if (gate) return gate;
  const { admin } = ctx;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const { data, error } = await admin.from("fin_payments").select("id, ref, direction, party_type, party_id, payment_date, amount, charges, method, reference, bank_account_id, status")
    .eq("tenant_id", tenantId).order("payment_date", { ascending: false }).limit(20000);
  if (error) return isSchemaPending(error) ? NextResponse.json({ rows: [] } satisfies ExportResponse) : NextResponse.json({ error: error.message }, { status: 500 });
  const pays = (data ?? []) as { id: string; ref: string; direction: string; party_type: string; party_id: string; payment_date: string; amount: number; charges: number; method: string | null; reference: string | null; bank_account_id: string; status: string }[];
  const [{ data: accts }, { data: sups }, { data: banks }] = await Promise.all([
    admin.from("accounts").select("id, name").eq("tenant_id", tenantId).in("id", [...new Set(pays.filter((p) => p.party_type === "account").map((p) => p.party_id))].slice(0, 5000)),
    admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).in("id", [...new Set(pays.filter((p) => p.party_type === "supplier").map((p) => p.party_id))].slice(0, 5000)),
    admin.from("fin_bank_accounts").select("id, name").eq("tenant_id", tenantId),
  ]);
  const name = new Map([...((accts ?? []) as { id: string; name: string }[]), ...((sups ?? []) as { id: string; name: string }[]), ...((banks ?? []) as { id: string; name: string }[])].map((r) => [r.id, r.name]));
  const rows = pays.map((p) => ({
    id: p.id, ref: p.ref, direction: p.direction === "out" ? "Payment" : "Receipt", payment_date: p.payment_date, party: name.get(p.party_id) ?? "",
    amount: String(p.amount), charges: Number(p.charges) ? String(p.charges) : "", method: p.method ?? "", reference: p.reference ?? "",
    bank_account: name.get(p.bank_account_id) ?? "", status: p.status,
  }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(FIN_PAYMENTS_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
