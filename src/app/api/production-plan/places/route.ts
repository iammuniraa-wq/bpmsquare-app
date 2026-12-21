import { NextResponse } from "next/server";
import { loadErpPlaces } from "@/lib/productionPlan/erpPlacesServer";
import { openPlanRequest } from "@/lib/productionPlan/server";

// GET /api/production-plan/places   -> { tables, bays }: the resources and resource groups D365 has, from the stored read-back. The Plant drawer asks for
// them when a mould is opened, so the board itself stays light.

export async function GET() {
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  return NextResponse.json(await loadErpPlaces(gate.req.admin, gate.req.tenantId));
}
