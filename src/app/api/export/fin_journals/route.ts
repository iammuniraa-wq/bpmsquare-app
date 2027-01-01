import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters } from "@/lib/import/exportServer";
import { FIN_JOURNALS_SPEC } from "@/lib/import/financeSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";

// One row per journal line, so an export can be edited and imported again as new drafts. The id column is the journal's.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_journals", false);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_journals");
  if (gate) return gate;
  const { admin } = ctx;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const [journals, lines, accounts, ccs] = await Promise.all([
    admin.from("fin_journals").select("id, ref, journal_date, description, status").eq("tenant_id", tenantId).order("journal_date", { ascending: false }).limit(5000),
    admin.from("fin_journal_lines").select("journal_id, line_no, account_id, debit, credit, description, cost_centre_id").eq("tenant_id", tenantId).order("line_no").limit(50000),
    admin.from("fin_accounts").select("id, code").eq("tenant_id", tenantId),
    admin.from("fin_cost_centres").select("id, code").eq("tenant_id", tenantId),
  ]);
  const code = new Map(((accounts.data ?? []) as { id: string; code: string }[]).map((a) => [a.id, a.code]));
  const cc = new Map(((ccs.data ?? []) as { id: string; code: string }[]).map((a) => [a.id, a.code]));
  const byJournal = new Map<string, { account_id: string; debit: number; credit: number; description: string | null; cost_centre_id: string | null }[]>();
  for (const l of (lines.data ?? []) as { journal_id: string; account_id: string; debit: number; credit: number; description: string | null; cost_centre_id: string | null }[]) {
    byJournal.set(l.journal_id, [...(byJournal.get(l.journal_id) ?? []), l]);
  }
  const rows = ((journals.data ?? []) as { id: string; ref: string; journal_date: string; description: string | null; status: string }[]).flatMap((j) =>
    (byJournal.get(j.id) ?? []).map((l) => ({
      id: j.id, journal_no: j.ref, ref: j.ref, status: j.status, journal_date: j.journal_date, description: j.description ?? "",
      account_code: code.get(l.account_id) ?? "", debit: Number(l.debit) ? String(l.debit) : "", credit: Number(l.credit) ? String(l.credit) : "",
      cost_centre: l.cost_centre_id ? cc.get(l.cost_centre_id) ?? "" : "", line_description: l.description ?? "",
    })));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(FIN_JOURNALS_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
