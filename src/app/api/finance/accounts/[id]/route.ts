import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { diffForLog, logChange } from "@/lib/changeLog";
import { bad, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { cleanAccount } from "@/lib/finance/accountInput";

type P = { params: Promise<{ id: string }> };

async function load(admin: SupabaseClient, tenantId: string, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("fin_accounts").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  return data as Record<string, unknown> | null;
}

export async function GET(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const row = await load(ctx.admin, ctx.tenantId, (await params).id);
  return row ? NextResponse.json({ row }) : bad("Not found", 404);
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can change accounts", 403);
  const before = await load(admin, tenantId, (await params).id);
  if (!before) return bad("Not found", 404);
  const parsed = await cleanAccount(admin, tenantId, { ...before, ...(await readJson(req)) }, before.id as string);
  if (!parsed.ok) return bad(parsed.error, 422);
  const { error } = await admin.from("fin_accounts").update({ ...parsed.value, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", before.id as string);
  if (error) return dbFailure(error, "An account with this code exists");
  await logChange(admin, { tenantId, objectType: "fin_accounts", objectId: before.id as string, objectLabel: `${parsed.value.code} ${parsed.value.name}`, action: "update", actorId: userId, actorEmail: email, changes: diffForLog("fin_accounts", before, parsed.value) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can delete accounts", 403);
  const before = await load(admin, tenantId, (await params).id);
  if (!before) return bad("Not found", 404);
  const { error } = await admin.from("fin_accounts").delete().eq("tenant_id", tenantId).eq("id", before.id as string);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_accounts", objectId: before.id as string, objectLabel: `${before.code} ${before.name}`, action: "delete", actorId: userId, actorEmail: email });
  return NextResponse.json({ ok: true });
}
