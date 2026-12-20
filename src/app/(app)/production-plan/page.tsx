import { notFound } from "next/navigation";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import PageHeader from "@/components/PageHeader";
import PlanBoardClient from "@/components/productionPlan/PlanBoardClient";
import { isIsoDay } from "@/lib/productionPlan/rules";
import { PLAN_TIPS } from "@/lib/productionPlan/tips";
import { defaultWorkingDays, loadBoard, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";

// Production plan: moulds down, working days across, one planned row per element piece. Hidden unless the workspace has the module
// (feature production_plan, platform-admin only). `?project=` opens the board for one project; `?week=` a given week.

export default async function ProductionPlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireWorkcenterView("production_plan");
  await requireFeature("production_plan");
  const gate = await openPlanRequest();
  if (!gate.ok) {
    if (gate.status === 404) notFound();
    return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>{gate.error}</p>;
  }
  const sp = await searchParams;
  const projectId = sp.project && UUID_RE.test(sp.project) ? sp.project : null;
  const board = await loadBoard(gate.req, { week: isIsoDay(sp.week) ? sp.week : null, projectId, workingDays: await defaultWorkingDays() });
  return (
    <div>
      <PageHeader title="Production plan" info={PLAN_TIPS.board} />
      <PlanBoardClient initial={board} today={new Date().toISOString().slice(0, 10)} projectId={projectId} />
    </div>
  );
}
