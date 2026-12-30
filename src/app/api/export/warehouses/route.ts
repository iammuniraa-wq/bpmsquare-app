import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { dwCaller } from "@/lib/logistics/dw";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId } = ctx;
  const gate = await assertObjectFeature(tenantId, "warehouses");
  if (gate) return gate;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const [fieldConfig, salesConfig, warehouses] = await Promise.all([
    getEffectiveFieldConfig(supabase, tenantId, "warehouse"),
    getSalesConfig(supabase, tenantId),
    fetchAllRows<Record<string, unknown>>(supabase, "warehouses", "*", tenantId),
  ]);
  const spec = buildObjectSpec("warehouses", fieldConfig, salesConfig);
  const rows = warehouses.map((raw) => ({ ...rowToExportValues(raw, spec.fields), id: raw.id as string }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(spec.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
