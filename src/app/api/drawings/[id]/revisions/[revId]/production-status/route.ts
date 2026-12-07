import { NextResponse, type NextRequest } from "next/server";
import { failResponse } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { loadElements } from "@/lib/drawings/server";
import { elementProductionStatus } from "@/lib/erpInsights/elementStatusServer";

// GET -> the D365 production status of each element of this revision: { available, asOf, byId, counts }. Read only, from the stored read-back;
// the ERP is not called. Unavailable (module off, no permission, ERP not connected, migration 0270 pending) is not an error: the elements are
// shown uncoloured.

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId);
  if (!opened.ok) return failResponse(opened);
  const { admin, supabase, tenantId, userId, role } = opened.req;
  const elements = await loadElements(admin, tenantId, opened.revision.id);
  return NextResponse.json(await elementProductionStatus({ admin, supabase, tenantId, userId, role, elements: elements.map((e) => ({ id: e.id, element_code: e.element_code })) }));
}
