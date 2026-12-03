import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { exportTechnical, technicalDwGate } from "@/lib/import/tenderTechnicalServer";

// Exports the schedule activities of a tender's technical bid, with real ids, to the people who see them on the screen. See lib/import/tenderTechnicalServer.ts.
export async function POST(request: NextRequest) {
  let supabase, tenantId, userId, role;
  try {
    ({ supabase, tenantId, userId, role } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  // A tenant without the module cannot read or write its data in bulk either.
  const gate = await assertObjectFeature(tenantId, "tender_schedule_activities");
  if (gate) return gate;
  const g = await technicalDwGate(supabase, tenantId, userId, role, "view");
  if (!g.ok) return g.response;

  return exportTechnical("tender_schedule_activities", tenantId, await request.json().catch(() => null));
}
