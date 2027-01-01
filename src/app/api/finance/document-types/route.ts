import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, readJson } from "@/lib/finance/server";
import { cleanDocType } from "@/lib/finance/docTypes";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET() {
  const ctx = await financeGuard("ledger");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.admin.from("fin_document_types").select("id, object, kind, name, prefix, settings, required_fields, is_default, active, sort_order").eq("tenant_id", ctx.tenantId).order("sort_order");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email } = ctx;
  const parsed = cleanDocType(await readJson(req));
  if (!parsed.ok) return bad(parsed.error, 422);
  const { data, error } = await admin.from("fin_document_types").insert({ ...parsed.value, tenant_id: tenantId, is_default: false }).select("id").single();
  if (error) return dbFailure(error, "A type with this name exists");
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: data.id, objectLabel: `Type ${parsed.value.name}`, action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ id: data.id }, { status: 201 });
}
