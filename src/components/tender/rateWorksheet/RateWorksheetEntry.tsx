"use client";

import Button from "@/components/ui/Button";
import { useTenantFeature } from "@/lib/tenant-context";
import { isWorksheetName } from "@/lib/tender/rateWorksheet/rules";

/**
 * The way into the rate worksheet from a BOQ row (docs/design/rate-worksheet.md). Draws nothing unless the platform-admin flag
 * `rate_worksheet` is on, so with it off the row panel is exactly what it was. The page and its routes check the flag again.
 */
export default function RateWorksheetEntry({ opportunityId, boqId, links, canEdit }: {
  opportunityId: string; boqId: string;
  /** The row's estimate links: one whose estimate is a worksheet means there is something to open. */
  links: readonly { estimate_name: string }[];
  canEdit: boolean;
}) {
  const on = useTenantFeature("rate_worksheet");
  if (!on) return null;
  const has = links.some((l) => isWorksheetName(l.estimate_name));
  if (!has && !canEdit) return null;
  return (
    <div>
      <Button href={`/pipeline/${opportunityId}/rate-worksheet/${boqId}`} variant="secondary" style={{ minHeight: 44 }} data-guide="boq.row.rate_worksheet">
        {has ? "Open rate worksheet" : "Build rate worksheet"}
      </Button>
    </div>
  );
}
