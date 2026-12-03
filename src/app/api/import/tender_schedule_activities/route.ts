import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { importTechnical, technicalDwGate } from "@/lib/import/tenderTechnicalServer";

// Adds schedule activities of a tender's technical bid from a flat file. See lib/import/tenderTechnicalServer.ts: the screen's own writers, no e-mail sent.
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
  const g = await technicalDwGate(supabase, tenantId, userId, role, "edit");
  if (!g.ok) return g.response;

  return importTechnical("tender_schedule_activities", tenantId, await request.json().catch(() => null));
}
