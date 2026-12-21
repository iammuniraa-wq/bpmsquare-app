import { NextResponse, type NextRequest } from "next/server";
import { getAuthUser } from "@/lib/supabase-server";
import { releaseWeek, takeBack } from "@/lib/productionPlan/releaseServer";
import { failureResponse, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";
import { MAX_PLACES } from "@/lib/productionPlan/writes";

// POST /api/production-plan/release   { week?, project_id? }   releases the planned pieces of that working week to D365 as one production order each, and
// retries the ones D365 has not accepted yet. While the production-order write is not connected the pieces are marked released and "waiting".
// DELETE { ids }   takes released pieces back to planned, as long as D365 has made no order for them. { back, left }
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

export async function DELETE(request: NextRequest) {
  const gate = await openPlanRequest({ write: true });
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const ids = body && Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string" && UUID_RE.test(x)))] : [];
  if (ids.length < 1 || ids.length > MAX_PLACES) return NextResponse.json({ error: `Take back between 1 and ${MAX_PLACES} pieces at a time` }, { status: 422 });
  const who = await getAuthUser();
  try {
    const done = await takeBack(gate.req, ids, who?.email ?? null);
    if (!done.ok) return NextResponse.json({ error: done.error }, { status: done.status });
    return NextResponse.json({ back: done.back, left: done.left });
  } catch (e) {
    return failureResponse(e);
  }
}
