import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import { answer, openQualityRequest } from "@/lib/quality/server";
import { DISPOSITION_LABEL, NCR_LABEL } from "@/lib/quality/words";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";

// Quality NCRs, one row each, with the real id (bpmsquare core section 3). EXPORT ONLY: evidence with sign-offs is never written by a file. The cost is never a column.
export async function POST(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, supabase } = gate.req;
  const featureGate = await assertObjectFeature(tenantId, "quality_ncrs");
  if (featureGate) return featureGate;
  const { filters = [] } = (await request.json().catch(() => ({}))) as { filters?: ExportFilter[] };

  const [fieldConfig, salesConfig, all] = await Promise.all([
    getEffectiveFieldConfig(supabase, tenantId, "quality_ncr"),
    getSalesConfig(supabase, tenantId),
    fetchAllRows<Record<string, unknown>>(admin, "quality_ncrs", "id, ref, title, status, against_dept, cause, disposition, project_label, correction_target, corrective_target, closed_at, custom_data", tenantId),
  ]);
  const spec = buildObjectSpec("quality_ncrs", fieldConfig, salesConfig);
  const rows = all.map((r) => {
    const values = rowToExportValues({ ...r, status: NCR_LABEL[r.status as keyof typeof NCR_LABEL], disposition: r.disposition ? DISPOSITION_LABEL[r.disposition as keyof typeof DISPOSITION_LABEL] : "" }, spec.fields);
    values.id = r.id as string;
    return values;
  });

  const typeByKey = new Map(spec.fields.map((f) => [f.key, f.type]));
  return NextResponse.json({ rows: applyFilters(rows, filters, typeByKey) } satisfies ExportResponse);
}
