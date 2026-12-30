import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard } from "@/lib/logistics/server";
import { cleanDocType } from "@/lib/logistics/docTypes";

export async function GET() {
  const ctx = await guard("logistics_document_types");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.supabase.from("logistics_document_types").select("*").eq("tenant_id", ctx.tenantId).order("object").order("sort_order").order("name");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("logistics_document_types");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change document types", 403);
  const parsed = cleanDocType(await req.json().catch(() => null));
  if (!parsed.ok) return bad(parsed.error);
  const v = parsed.value;
  if (v.is_default) await admin.from("logistics_document_types").update({ is_default: false }).eq("tenant_id", tenantId).eq("object", v.object).eq("kind", v.kind);
  const { data, error } = await admin.from("logistics_document_types").insert({ ...v, tenant_id: tenantId }).select("*").single();
  if (error) return dbFailure(error, "A type with this name already exists");
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "logistics_settings", objectId: (data as { id: string }).id, objectLabel: v.name, action: "create", actorId: userId, actorEmail: user?.email, changes: diffForLog("logistics_document_types", {}, v) });
  return NextResponse.json(data, { status: 201 });
}
