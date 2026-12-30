import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, nextDocRef, paging } from "@/lib/logistics/server";
import { readJournalBody, replaceJournalLines } from "@/lib/logistics/journalServer";

export async function GET(req: NextRequest) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = ctx.supabase.from("stock_journals").select("id, ref, kind, status, posting_date, note, warehouses(code)", { count: "exact" }).eq("tenant_id", ctx.tenantId);
  const status = url.searchParams.get("status");
  if (status) q = q.eq("status", status);
  const { data, error, count } = await q.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, page_size: size });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const read = await readJournalBody(ctx, await req.json().catch(() => ({})));
  if ("res" in read) return read.res;
  const ref = await nextDocRef(admin, tenantId, "stock_journals", "SJ");
  const { data, error } = await admin.from("stock_journals").insert({ ...read.header, ref, tenant_id: tenantId, created_by: userId }).select("*").single();
  if (error) return dbFailure(error, "That number was just taken, save again");
  const id = (data as { id: string }).id;
  const failed = await replaceJournalLines(ctx, id, read.lines);
  if (failed) {
    await admin.from("stock_journals").delete().eq("id", id).eq("tenant_id", tenantId);
    return failed;
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_journals", objectId: id, objectLabel: ref, action: "create", actorId: userId, actorEmail: user?.email, changes: diffForLog("stock_journals", {}, read.header) });
  return NextResponse.json(data, { status: 201 });
}
