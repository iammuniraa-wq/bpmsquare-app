import { notFound } from "next/navigation";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import PlanScreen from "@/components/productionPlan/PlanScreen";
import { isIsoDay } from "@/lib/productionPlan/rules";
import { failureOf, loadBoard, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";

// Production plan: casting tables and hollow-core lines, working days across. Hidden unless the workspace has the module (feature production_plan,
// platform-admin only). `?project=` opens it filtered to one project; `?week=` on a given week. The screen fills the height the Shell gives.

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
  let board;
  try {
    board = await loadBoard(gate.req, { week: isIsoDay(sp.week) ? sp.week : null });
  } catch (e) {
    return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>{failureOf(e).error}</p>;
  }
  return (
    <div data-plan-frame="" style={{ height: "calc(100dvh - 150px)", minHeight: 480, margin: "-8px -12px 0", display: "flex", flexDirection: "column" }}>
      <PlanScreen initial={board} projectId={projectId} />
    </div>
  );
}
