import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import { answer, openQualityRequest } from "@/lib/quality/server";
import { SAMPLE_LABEL } from "@/lib/quality/words";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";

// Quality test samples, one row each, with the real id (bpmsquare core section 3). EXPORT ONLY: evidence with sign-offs is never written by a file.
export async function POST(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, supabase } = gate.req;
  const featureGate = await assertObjectFeature(tenantId, "quality_test_samples");
  if (featureGate) return featureGate;
  const { filters = [] } = (await request.json().catch(() => ({}))) as { filters?: ExportFilter[] };

  const [fieldConfig, salesConfig, all] = await Promise.all([
    getEffectiveFieldConfig(supabase, tenantId, "quality_test_sample"),
    getSalesConfig(supabase, tenantId),
    fetchAllRows<Record<string, unknown>>(admin, "quality_test_samples", "id, ref, mix_ref, cast_date, specimen, required_mpa, status, project_label, custom_data", tenantId),
  ]);
  const spec = buildObjectSpec("quality_test_samples", fieldConfig, salesConfig);
  const rows = all.map((r) => {
    const values = rowToExportValues({ ...r, status: SAMPLE_LABEL[r.status as keyof typeof SAMPLE_LABEL] }, spec.fields);
    values.id = r.id as string;
    return values;
  });

  const typeByKey = new Map(spec.fields.map((f) => [f.key, f.type]));
  return NextResponse.json({ rows: applyFilters(rows, filters, typeByKey) } satisfies ExportResponse);
}
