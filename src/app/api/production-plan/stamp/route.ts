import { NextResponse } from "next/server";
import { failureResponse, loadStamp, openPlanRequest } from "@/lib/productionPlan/server";

// GET -> { stamp }. Four small counts that tell the open boards whether anyone changed the plan; the board itself is loaded only when it did.
// The workspace always comes from the session.

export async function GET() {
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  try {
    return NextResponse.json({ stamp: await loadStamp(gate.req.admin, gate.req.tenantId) });
  } catch (e) {
    return failureResponse(e);
  }
}
