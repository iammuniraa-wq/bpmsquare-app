import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { canEditWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, ownsRow } from "@/lib/logistics/server";

type P = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: P) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!(await ownsRow(ctx.supabase, ctx.tenantId, "products", id))) return bad("Not found", 404);
  const { data, error } = await ctx.supabase.from("product_uoms").select("*").eq("tenant_id", ctx.tenantId).eq("product_id", id).order("uom");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

/** The whole list: { rows: [{ uom, factor, barcode?, for_purchase?, for_sales? }] }. */
export async function PUT(req: NextRequest, { params }: P) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, admin, tenantId, userId, role } = ctx;
  if (!canEditWorkcenter(await resolvePermissions(supabase, tenantId, userId, role), "products")) return bad("You cannot edit products", 403);
  const { id } = await params;
  if (!(await ownsRow(admin, tenantId, "products", id))) return bad("Not found", 404);
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.rows) || body.rows.length > 20) return bad("Send the list of units");

  const rows: Record<string, unknown>[] = [];
  for (const r of body.rows as Record<string, unknown>[]) {
    const uom = String(r.uom ?? "").trim().slice(0, 20);
    const factor = Number(r.factor);
    if (!uom) return bad("Every unit needs a name");
    if (!Number.isFinite(factor) || factor <= 0 || factor >= 1e9) return bad(`Factor of ${uom} must be above zero`);
    if (rows.some((x) => String(x.uom).toLowerCase() === uom.toLowerCase())) return bad(`${uom} is listed twice`);
    rows.push({ tenant_id: tenantId, product_id: id, uom, factor, barcode: String(r.barcode ?? "").trim().slice(0, 60) || null, for_purchase: r.for_purchase === true, for_sales: r.for_sales === true });
  }
  const del = await admin.from("product_uoms").delete().eq("tenant_id", tenantId).eq("product_id", id);
  if (del.error) return dbFailure(del.error);
  if (rows.length) {
    const { error } = await admin.from("product_uoms").insert(rows);
    if (error) return dbFailure(error, "That barcode is already used");
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "products", objectId: id, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "units", from: null, to: rows.map((r) => `${r.uom} = ${r.factor}`).join(", ") || "none" }] });
  return NextResponse.json({ ok: true });
}
