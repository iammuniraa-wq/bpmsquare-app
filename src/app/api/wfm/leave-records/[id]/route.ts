import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmSupervisor } from "@/lib/wfm/server";
import { canApproveFor } from "@/lib/wfm/scope";


// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 60;

// DELETE /api/wfm/leave-records/[id] — remove a mistaken entry.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requireWfmSupervisor();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { tenantId } = ctx;
  const { id } = await params;

  const admin = createAdminSupabase();
  const { data: record } = await admin.from("wfm_leave_records").select("employee_id, date_from").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!record) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const allowed = await canApproveFor(ctx, record.employee_id as string, record.date_from as string);
  if (!allowed.ok) return NextResponse.json({ error: allowed.reason }, { status: 403 });
  const { error } = await admin.from("wfm_leave_records").delete().eq("id", id).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
