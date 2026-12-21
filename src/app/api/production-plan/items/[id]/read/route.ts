import { NextResponse } from "next/server";
import { failureResponse, openPlanRequest } from "@/lib/productionPlan/server";
import { readItemFromDrawing } from "@/lib/productionPlan/readDetailsServer";
import { getAuthUser } from "@/lib/supabase-server";

// POST -> { ok: true, found: string[], notes: string[] }. The model reads this item's size, openings and strands from its released drawing and the result is
// stored as "read by AI". A value a person typed is never replaced. Credits are used (the workspace's monthly allowance).

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  try {
    const actor = (await getAuthUser())?.email ?? null;
    const out = await readItemFromDrawing(gate.req, id, actor);
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json({ ok: true, found: out.found, notes: out.notes });
  } catch (e) {
    return failureResponse(e);
  }
}
