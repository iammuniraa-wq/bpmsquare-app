import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { getEffectiveFieldConfig, getSalesConfig } from "@/lib/fieldConfig";
import { buildObjectSpec } from "@/lib/import/registrySchema";
import { applyFilters, rowToExportValues } from "@/lib/import/exportServer";
import { fetchAllRows } from "@/lib/import/server";
import { answer, openQualityRequest } from "@/lib/quality/server";
import { OUTCOME_LABEL, RFI_LABEL, STAGE_LABEL, STATUS_LABEL } from "@/lib/quality/words";
import type { ExportFilter, ExportResponse } from "@/lib/import/types";

// Quality checks, one row each, with the real id (bpmsquare core section 3). EXPORT ONLY: evidence with sign-offs is never written by a file.
export async function POST(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, supabase } = gate.req;
  const featureGate = await assertObjectFeature(tenantId, "quality_checks");
  if (featureGate) return featureGate;
  const { filters = [] } = (await request.json().catch(() => ({}))) as { filters?: ExportFilter[] };

  const [fieldConfig, salesConfig, all] = await Promise.all([
    getEffectiveFieldConfig(supabase, tenantId, "quality_check"),
    getSalesConfig(supabase, tenantId),
    fetchAllRows<Record<string, unknown>>(admin, "quality_checks", "id, ref, template_name, stage, status, outcome, check_date, project_label, place_label, source_ref, rfi_status, custom_data", tenantId),
  ]);
  const spec = buildObjectSpec("quality_checks", fieldConfig, salesConfig);
  const rows = all.map((r) => {
    const values = rowToExportValues({ ...r, stage: STAGE_LABEL[r.stage as keyof typeof STAGE_LABEL], status: STATUS_LABEL[r.status as keyof typeof STATUS_LABEL], outcome: r.outcome ? OUTCOME_LABEL[r.outcome as keyof typeof OUTCOME_LABEL] : "", rfi_status: RFI_LABEL[r.rfi_status as keyof typeof RFI_LABEL] }, spec.fields);
    values.id = r.id as string;
    return values;
  });

  const typeByKey = new Map(spec.fields.map((f) => [f.key, f.type]));
  return NextResponse.json({ rows: applyFilters(rows, filters, typeByKey) } satisfies ExportResponse);
}
