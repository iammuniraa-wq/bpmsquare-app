import { notFound } from "next/navigation";
import { requireFeature, getTenant } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";
import { openWorksheetRequest, worksheetState } from "@/lib/tender/rateWorksheet/server";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import RateWorksheet from "@/components/tender/rateWorksheet/RateWorksheet";

/**
 * The rate worksheet of one BOQ line (docs/design/rate-worksheet.md). Same door as its routes: the Pipeline module and workcenter, the
 * platform-admin flag rate_worksheet, then everything a tender estimate route asks (gcc_tender, a tender deal of THIS workspace, the
 * estimator module and the Estimates view). Anything else is a 404, so the page does not reveal that a worksheet exists.
 */
export default async function RateWorksheetPage({ params }: { params: Promise<{ id: string; boqId: string }> }) {
  await requireWorkcenterView("pipeline");
  await requireFeature("pipeline");
  const { id, boqId } = await params;
  const tenant = await getTenant();
  if (tenant?.features?.rate_worksheet !== true) notFound();
  const gate = await openWorksheetRequest(id, "view");
  if (!gate.ok) notFound();
  const out = await worksheetState(gate.req, boqId);
  const back = `${ROUTES.pipelineDetail(id)}?tab=boq`;
  if (!out.ok) {
    if (out.status !== 503) notFound();
    return <Card padding={0}><EmptyState title="The rate worksheet is waiting for a database update" text={out.error} /></Card>;
  }
  return (
    <div className="bpm-form-page">
      <TabTitle title={`Rate worksheet · ${out.state.line.item_no ?? out.state.line.description}`} />
      <RateWorksheet opportunityId={id} initial={out.state} backHref={back} />
    </div>
  );
}
