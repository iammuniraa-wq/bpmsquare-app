import { NextResponse, type NextRequest } from "next/server";
import { failureResponse, loadBoard, openPlanRequest } from "@/lib/productionPlan/server";
import { isIsoDay } from "@/lib/productionPlan/rules";

// GET /api/production-plan?week=YYYY-MM-DD   the board of the three working weeks from the week that holds `week`: moulds, the pieces planned in them,
// every item of the open projects, the site needs and the settings. The project filter is the screen's, so `project` is accepted and not applied here.
// The workspace always comes from the session.

export async function GET(request: NextRequest) {
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const week = request.nextUrl.searchParams.get("week");
  try {
    return NextResponse.json(await loadBoard(gate.req, { week: isIsoDay(week) ? week : null }));
  } catch (e) {
    return failureResponse(e);
  }
}
