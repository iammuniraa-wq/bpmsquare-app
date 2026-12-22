import "server-only";
import { loadFiles, loadOne, loadSubjects, NCR_COLS, type QualityCtx } from "./server";
import type { QualityNcr } from "@/lib/types";

export async function loadNcr(req: QualityCtx, id: unknown) {
  const ncr = await loadOne<QualityNcr>(req.admin, req.tenantId, "quality_ncrs", NCR_COLS, id);
  if (!ncr) return null;
  const [subjects, files] = await Promise.all([
    loadSubjects(req.admin, req.tenantId, "ncr", [ncr.id]),
    loadFiles(req.admin, req.tenantId, "ncr", ncr.id),
  ]);
  return { ncr, subjects, files };
}

/** Cost is for admins and the people who decide a step of this NCR; nobody else is sent it. */
export const seesCost = (req: QualityCtx, ncr: QualityNcr): boolean =>
  req.role === "admin" || (ncr.approvals ?? []).some((s) => s.user_ids.includes(req.userId));

export const ncrLabel = (n: { ref: string | null; title: string }): string => n.ref ?? n.title;
