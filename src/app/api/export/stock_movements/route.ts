import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { STOCK_MOVEMENTS_SPEC } from "@/lib/import/logisticsSchema";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";
import { readAllPages } from "@/lib/pagedRead";
import { dwCaller } from "@/lib/logistics/dw";
import { movementLabel } from "@/lib/logistics/movementTypes";

type Row = {
  id: string; movement_type: string; is_reversal: boolean; direction: number; qty: number;
  products: { sku: string | null; name: string; uom: string | null } | null; warehouses: { code: string } | null; warehouse_bins: { code: string } | null;
  stock_documents: { ref: string; posting_date: string } | null;
};

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId } = ctx;
  const gate = await assertObjectFeature(tenantId, "stock_movements");
  if (gate) return gate;
  const { filters = [] } = (await request.json()) as { filters?: ExportFilter[] };
  const { data, error } = await readAllPages<Row>((a, b) => supabase.from("stock_movements")
    .select("id, movement_type, is_reversal, direction, qty, products(sku, name, uom), warehouses(code), warehouse_bins(code), stock_documents!stock_movements_tenant_id_document_id_fkey(ref, posting_date)")
    .eq("tenant_id", tenantId).order("created_at", { ascending: false }).order("id").range(a, b) as never);
  if (error) return NextResponse.json({ error: "Could not read the movements" }, { status: 500 });
  const rows = (data ?? []).map((m) => ({
    ...rowToExportValues({
      document: m.stock_documents?.ref, posting_date: m.stock_documents?.posting_date, movement: movementLabel(m.movement_type, m.is_reversal),
      sku: m.products?.sku, item: m.products?.name, warehouse: m.warehouses?.code, bin: m.warehouse_bins?.code, quantity: m.direction * Number(m.qty), uom: m.products?.uom,
    }, STOCK_MOVEMENTS_SPEC.fields),
    id: m.id,
  }));
  return NextResponse.json({ rows: applyFilters(rows, filters, new Map(STOCK_MOVEMENTS_SPEC.fields.map((f) => [f.key, f.type]))) } satisfies ExportResponse);
}
