import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { STOCK_ON_HAND_SPEC } from "@/lib/import/logisticsSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { dwCaller } from "@/lib/logistics/dw";
import { loadOnHand } from "@/lib/logistics/stockServer";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId, role } = ctx;
  const gate = await assertObjectFeature(tenantId, "stock_on_hand");
  if (gate) return gate;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const { rows: stock, error } = await loadOnHand(supabase, tenantId, {});
  if (error) return NextResponse.json({ error: "Could not read the stock" }, { status: 500 });
  // Value is cost: admins only here.
  const rows = stock.map((r) => ({ ...rowToExportValues(role === "admin" ? r : { ...r, value: null }, STOCK_ON_HAND_SPEC.fields), id: r.key }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(STOCK_ON_HAND_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
