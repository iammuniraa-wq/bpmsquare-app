import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid } from "@/lib/logistics/server";
import { loadCount } from "@/lib/logistics/countServer";

// POST start | review | recount { line_ids } | post | cancel. draft -> counting -> review -> posted.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await guard("stock_counts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, controller } = ctx;
  const { id, action } = await params;
  const row = await loadCount(ctx, id);
  if (!row) return bad("Not found", 404);
  const body = await req.json().catch(() => ({}));
  const setStatus = (status: string, from: string) =>
    admin.from("stock_counts").update({ status, updated_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId).eq("status", from).select("id");

  let to: string;
  if (action === "start") {
    const { error } = await admin.rpc("lg_start_count", { p_tenant: tenantId, p_count_id: row.id, p_user: userId });
    if (error) return dbFailure(error);
    to = "counting";
  } else if (action === "review") {
    if (row.status !== "counting") return bad("The count is not running", 409);
    const { data: open, error } = await admin.from("stock_count_lines").select("id").eq("tenant_id", tenantId).eq("count_id", row.id).is("counted_qty", null).limit(1);
    if (error) return dbFailure(error);
    if (open?.length) return bad("Some lines are not counted yet. Enter 0 where nothing was found.", 409);
    const res = await setStatus("review", "counting");
    if (res.error) return dbFailure(res.error);
    to = "review";
  } else if (action === "recount") {
    if (!controller) return bad("Only a stock controller can ask for a recount", 403);
    if (row.status !== "review") return bad("The count is not in review", 409);
    const ids = Array.isArray(body?.line_ids) ? (body.line_ids as unknown[]).filter(isUuid) : [];
    if (ids.length === 0) return bad("Choose the lines to count again");
    const upd = await admin.from("stock_count_lines").update({ recount: true, counted_qty: null }).eq("tenant_id", tenantId).eq("count_id", row.id).in("id", ids);
    if (upd.error) return dbFailure(upd.error);
    const res = await setStatus("counting", "review");
    if (res.error) return dbFailure(res.error);
    to = "counting";
  } else if (action === "post") {
    if (!controller) return bad("Only a stock controller can post differences", 403);
    const { error } = await admin.rpc("lg_post_count", { p_tenant: tenantId, p_count_id: row.id, p_user: userId });
    if (error) return dbFailure(error);
    to = "posted";
  } else if (action === "cancel") {
    if (row.status === "posted" || row.status === "cancelled") return bad("This count is closed", 409);
    const res = await setStatus("cancelled", row.status);
    if (res.error) return dbFailure(res.error);
    to = "cancelled";
  } else return bad("Not found", 404);

  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_counts", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "status", from: row.status, to }] });
  return NextResponse.json({ ok: true, status: to });
}
