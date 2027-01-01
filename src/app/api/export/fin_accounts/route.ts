import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";

export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_accounts", false);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_accounts");
  if (gate) return gate;
  const { supabase } = ctx;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const [fieldConfig, salesConfig, accounts] = await Promise.all([
    getEffectiveFieldConfig(supabase, tenantId, "fin_account"),
    getSalesConfig(supabase, tenantId),
    fetchAllRows<Record<string, unknown>>(ctx.admin, "fin_accounts", "*", tenantId),
  ]);
  const spec = buildObjectSpec("fin_accounts", fieldConfig, salesConfig);
  const rows = accounts.map((raw) => ({ ...rowToExportValues(raw, spec.fields), id: raw.id as string }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(spec.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
