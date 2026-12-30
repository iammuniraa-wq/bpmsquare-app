import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import { WAREHOUSE_BINS_SPEC } from "@/lib/import/logisticsSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { dwCaller } from "@/lib/logistics/dw";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId } = ctx;
  const gate = await assertObjectFeature(tenantId, "warehouse_bins");
  if (gate) return gate;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const [bins, warehouses] = await Promise.all([
    fetchAllRows<Record<string, unknown>>(supabase, "warehouse_bins", "*", tenantId),
    fetchAllRows<{ id: string; code: string }>(supabase, "warehouses", "id, code", tenantId),
  ]);
  const code = new Map(warehouses.map((w) => [w.id, w.code]));
  const rows = bins.map((raw) => ({
    ...rowToExportValues({ ...raw, warehouse_code: code.get(raw.warehouse_id as string) ?? "" }, WAREHOUSE_BINS_SPEC.fields),
    id: raw.id as string,
  }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(WAREHOUSE_BINS_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
