import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { readAllPages } from "@/lib/pagedRead";
import { bad, dbFailure, guard, ownsRow } from "@/lib/logistics/server";
import { expandBinRange } from "@/lib/logistics/bins";
import { BIN_KINDS, type BinKind } from "@/lib/logistics/types";

type P = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: P) {
  const ctx = await guard("warehouse_bins");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!(await ownsRow(ctx.supabase, ctx.tenantId, "warehouses", id))) return bad("Not found", 404);
  const { data, error } = await readAllPages((a, b) => ctx.supabase.from("warehouse_bins").select("*").eq("tenant_id", ctx.tenantId).eq("warehouse_id", id).order("code").order("id").range(a, b));
  if (error) return dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

/** { from, to?, zone?, kind? } makes one bin or a whole range. */
export async function POST(req: NextRequest, { params }: P) {
  const ctx = await guard("warehouse_bins");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can add bins", 403);
  const { id } = await params;
  if (!(await ownsRow(admin, tenantId, "warehouses", id))) return bad("Not found", 404);
  const body = await req.json().catch(() => ({}));
  const range = expandBinRange(String(body?.from ?? ""), String(body?.to ?? ""));
  if (!range.ok) return bad(range.error);
  const kind: BinKind = BIN_KINDS.includes(body?.kind) ? body.kind : "storage";
  const zone = String(body?.zone ?? "").trim().slice(0, 40) || null;
  const { data, error } = await admin.from("warehouse_bins")
    .upsert(range.codes.map((code) => ({ tenant_id: tenantId, warehouse_id: id, code, zone, kind })), { onConflict: "tenant_id,warehouse_id,code", ignoreDuplicates: true })
    .select("id");
  if (error) return dbFailure(error);
  const added = (data ?? []).length;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "warehouses", objectId: id, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "bins added", from: null, to: `${added} (${range.codes[0]} to ${range.codes[range.codes.length - 1]})` }] });
  return NextResponse.json({ added }, { status: 201 });
}
