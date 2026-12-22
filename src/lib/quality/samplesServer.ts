import "server-only";
import { loadOne, loadSubjects, readFailed, RESULT_COLS, SAMPLE_COLS, type QualityCtx } from "./server";
import type { QualityTestResult, QualityTestSample } from "@/lib/types";

export async function loadSample(req: QualityCtx, id: unknown) {
  const sample = await loadOne<QualityTestSample>(req.admin, req.tenantId, "quality_test_samples", SAMPLE_COLS, id);
  if (!sample) return null;
  const [results, subjects] = await Promise.all([
    req.admin.from("quality_test_results").select(RESULT_COLS).eq("tenant_id", req.tenantId).eq("sample_id", sample.id).order("age_days").order("specimen_no"),
    loadSubjects(req.admin, req.tenantId, "sample", [sample.id]),
  ]);
  if (results.error) readFailed(results.error, "test results");
  return { sample, results: (results.data ?? []) as unknown as QualityTestResult[], subjects };
}
