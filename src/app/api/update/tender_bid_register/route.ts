import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { updateTechnical, technicalDwGate } from "@/lib/import/tenderTechnicalServer";

// Bulk-edits internal review entries of a tender (reviews, deviations, risks; internal only), matched by Record ID only. See lib/import/tenderTechnicalServer.ts.
export async function POST(request: NextRequest) {
  let supabase, tenantId, userId, role;
  try {
    ({ supabase, tenantId, userId, role } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  // A tenant without the module cannot read or write its data in bulk either.
  const gate = await assertObjectFeature(tenantId, "tender_bid_register");
  if (gate) return gate;
  const g = await technicalDwGate(supabase, tenantId, userId, role, "edit");
  if (!g.ok) return g.response;

  return updateTechnical("tender_bid_register", tenantId, await request.json().catch(() => null));
}
