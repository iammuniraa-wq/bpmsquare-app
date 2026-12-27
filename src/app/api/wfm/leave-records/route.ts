import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { canApproveFor } from "@/lib/wfm/scope";
import { requireWfmSupervisor } from "@/lib/wfm/server";
import { wfmLeaveRecordsPayload } from "@/lib/wfm/bootstrap";
import { readListParams } from "@/lib/wfm/pagedList";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { assertLeaveOffered, loadLeaveType, monthlyLimitError } from "@/lib/wfm/leaveServer";


// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/wfm/leave-records — admin-entered leave, optionally ?employee_id=.
export async function GET(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfmSupervisor();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  try {
    const scope = await resolveWfmScope(ctx);
    return NextResponse.json(
      await wfmLeaveRecordsPayload(ctx.supabase, ctx.tenantId, request.nextUrl.searchParams.get("employee_id"), scope, readListParams(request.nextUrl.searchParams).since)
    );
  } catch (e: unknown) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// POST /api/wfm/leave-records — admin enters a leave record for an employee.
// v1 has no employee self-application workflow (spec §9.2) -- this is the
// only way leave gets recorded, same admin-entered pattern as manual punches.
export async function POST(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfmSupervisor();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { tenantId, userId } = ctx;

  const body = await request.json().catch(() => null);
  const { employee_id, leave_type_id, date_from, date_to, half_day, remarks } = (body ?? {}) as {
    employee_id?: string; leave_type_id?: string; date_from?: string; date_to?: string;
    half_day?: boolean; remarks?: string;
  };
  if (!employee_id || !leave_type_id || !date_from || !date_to || !DATE_RE.test(date_from) || !DATE_RE.test(date_to)) {
    return NextResponse.json({ error: "employee_id, leave_type_id, date_from and date_to are required" }, { status: 400 });
  }
  if (date_to < date_from) {
    return NextResponse.json({ error: "date_to cannot be before date_from" }, { status: 400 });
  }

  const admin = createAdminSupabase();

  // Client-supplied foreign ids must resolve inside this tenant.
  const [{ data: employee }, leaveType] = await Promise.all([
    admin.from("employees").select("id").eq("id", employee_id).eq("tenant_id", tenantId).maybeSingle(),
    loadLeaveType(admin, tenantId, leave_type_id),
  ]);
  if (!employee) return NextResponse.json({ error: "Unknown employee" }, { status: 400 });
  if (!leaveType) return NextResponse.json({ error: "Unknown leave type" }, { status: 400 });

  // Same authority as approving a leave request: never your own, only inside your sites. A record here counts as
  // granted leave in the monthly summary, so it must not be the way around an approval.
  const allowed = await canApproveFor(ctx, employee_id, date_from);
  if (!allowed.ok) return NextResponse.json({ error: allowed.reason }, { status: 403 });

  // Rules by employment type bind admin entry too, so Sick cannot be filed by accident for a type that is not offered it.
  const offeredError = await assertLeaveOffered(admin, tenantId, employee_id, leaveType, date_from);
  if (offeredError) return NextResponse.json({ error: offeredError }, { status: 400 });

  // The monthly limit (0109) binds admin entry too -- the policy is the
  // policy; an exception is a deliberate change to the type, not a quiet
  // record behind the employee's back.
  const limitError = await monthlyLimitError(admin, tenantId, employee_id, leaveType, { date_from, date_to, half_day: half_day === true });
  if (limitError) return NextResponse.json({ error: limitError }, { status: 400 });

  const { data, error } = await admin
    .from("wfm_leave_records")
    .insert({
      tenant_id: tenantId,
      employee_id,
      leave_type_id,
      date_from,
      date_to,
      half_day: half_day === true,
      remarks: remarks?.trim() || null,
      entered_by: userId,
    })
    .select("id, employee_id, leave_type_id, date_from, date_to, half_day, remarks")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
