import { NextResponse } from "next/server";
import { requireWfm } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";

export const maxDuration = 30;

// GET /api/wfm/me/request-counts -- the numbers behind the My Details "Requests" badge, without the lists: pending
// leave, pending OT/WFH requests and open clarifications. Filtered exactly as the three list routes filter (own rows
// for an employee, the scoped queue for a supervisor), so the badge matches the lists once they are opened.
export async function GET() {
  let ctx;
  try {
    ctx = await requireWfm();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { supabase, tenantId, employee, isSupervisor } = ctx;
  if (!isSupervisor && !employee) return NextResponse.json({ error: "No employee profile" }, { status: 403 });

  let employeeIds: string[] | null = null;
  if (!isSupervisor) employeeIds = [employee!.id];
  else {
    const scope = await resolveWfmScope(ctx);
    if (!scope.unrestricted) employeeIds = scope.employeeIds ?? [];
  }

  const count = async (table: string, status: string) => {
    let q = supabase.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", status);
    if (employeeIds) q = q.in("employee_id", employeeIds);
    const { count: n } = await q;
    return n ?? 0;
  };
  const [leave, advance, clarifications] = await Promise.all([
    count("wfm_leave_requests", "pending"),
    count("wfm_advance_requests", "pending"),
    count("wfm_clarification_threads", "open"),
  ]);
  return NextResponse.json({ leave, advance, clarifications });
}
