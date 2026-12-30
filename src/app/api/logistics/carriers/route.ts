import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard } from "@/lib/logistics/server";
import { cleanCarrier } from "@/lib/logistics/carrierInput";

export async function GET() {
  const ctx = await guard("carriers");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.supabase.from("carriers").select("*").eq("tenant_id", ctx.tenantId).order("name");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("carriers");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change carriers", 403);
  const parsed = await cleanCarrier(await req.json().catch(() => null), true);
  if (!parsed.ok) return bad(parsed.error);
  const { data, error } = await admin.from("carriers").insert({ ...parsed.value, tenant_id: tenantId }).select("*").single();
  if (error) return dbFailure(error, "A carrier with this name already exists");
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "carriers", objectId: (data as { id: string }).id, objectLabel: parsed.value.name as string, action: "create", actorId: userId, actorEmail: user?.email, changes: diffForLog("carriers", {}, parsed.value) });
  return NextResponse.json(data, { status: 201 });
}
