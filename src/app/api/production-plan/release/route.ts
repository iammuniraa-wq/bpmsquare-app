import { NextResponse, type NextRequest } from "next/server";
import { getAuthUser } from "@/lib/supabase-server";
import { releaseWeek } from "@/lib/productionPlan/releaseServer";
import { failureResponse, openPlanRequest } from "@/lib/productionPlan/server";

// POST /api/production-plan/release   { week?, project_id? }   releases the planned pieces of that working week to D365 as one production order each, and
// retries the ones D365 has not accepted yet. While the production-order write is not connected the pieces are marked released and "waiting".
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const who = await getAuthUser();
  try {
    const done = await releaseWeek(gate.req, body ?? {}, who?.email ?? null);
    if (!done.ok) return NextResponse.json({ error: done.error, ...(done.extra ?? {}) }, { status: done.status });
    return NextResponse.json(done.outcome);
  } catch (e) {
    return failureResponse(e);
  }
}
