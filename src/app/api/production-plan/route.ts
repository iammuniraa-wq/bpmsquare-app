import { NextResponse, type NextRequest } from "next/server";
import { defaultWorkingDays, loadBoard, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";
import { isIsoDay } from "@/lib/productionPlan/rules";

// GET /api/production-plan?week=YYYY-MM-DD&project=<id>   the board of the calendar week that holds `week`: moulds, the pieces planned that week, and what is
// left to plan. The workspace always comes from the session.

export async function GET(request: NextRequest) {
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const sp = request.nextUrl.searchParams;
  const week = sp.get("week");
  const project = sp.get("project");
  const board = await loadBoard(gate.req, {
    week: isIsoDay(week) ? week : null,
    projectId: project && UUID_RE.test(project) ? project : null,
    workingDays: await defaultWorkingDays(),
  });
  return NextResponse.json(board);
}
