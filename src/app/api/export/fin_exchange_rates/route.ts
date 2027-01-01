import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import { FIN_EXCHANGE_RATES_SPEC } from "@/lib/import/financeSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";

export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_exchange_rates", false);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_exchange_rates");
  if (gate) return gate;
  // Finance tables have no member policy: read with the service role, tenant-filtered by fetchAllRows.
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const rows = (await fetchAllRows<Record<string, unknown>>(ctx.admin, "fin_exchange_rates", "id, currency, rate_date, rate", tenantId))
    .map((raw) => ({ ...rowToExportValues({ ...raw, rate: String(raw.rate) }, FIN_EXCHANGE_RATES_SPEC.fields), id: raw.id as string }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(FIN_EXCHANGE_RATES_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
