import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard } from "@/lib/logistics/server";
import { loadJournal, readJournalBody, replaceJournalLines } from "@/lib/logistics/journalServer";
import { loadDocLines } from "@/lib/logistics/docLines";

type P = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: P) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadJournal(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const { lines, error } = await loadDocLines(ctx.supabase, ctx.tenantId, "stock_journal_lines", "journal_id", row.id);
  if (error) return dbFailure(error);
  return NextResponse.json({ ...row, lines, controller: ctx.controller });
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await guard("stock_journals");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const before = await loadJournal(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  if (before.status !== "draft") return bad("A posted adjustment cannot be edited", 409);
  const read = await readJournalBody(ctx, await req.json().catch(() => ({})));
  if ("res" in read) return read.res;
  const { error } = await admin.from("stock_journals").update({ ...read.header, updated_at: new Date().toISOString() }).eq("id", before.id).eq("tenant_id", tenantId).eq("status", "draft");
  if (error) return dbFailure(error);
  const failed = await replaceJournalLines(ctx, before.id, read.lines);
  if (failed) return failed;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_journals", objectId: before.id, objectLabel: before.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: diffForLog("stock_journals", before, read.header) });
  return NextResponse.json({ ok: true });
}
