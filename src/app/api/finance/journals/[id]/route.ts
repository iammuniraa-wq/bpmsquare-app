import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, customOnly, dbFailure, financeGuard, readJson } from "@/lib/finance/server";
import { cleanJournal, loadJournal, replaceLines, tenantEntities } from "@/lib/finance/journalServer";

type P = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_journals");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadJournal(ctx.admin, ctx.tenantId, (await params).id);
  if (!row) return bad("Not found", 404);
  return NextResponse.json({ row, controller: ctx.controller, me: ctx.userId });
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_journals");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const row = await loadJournal(admin, tenantId, (await params).id);
  if (!row) return bad("Not found", 404);
  const body = await readJson(req);
  // Custom fields describe the journal and move no money, so they stay editable after posting.
  const custom = customOnly(body);
  if (custom) {
    const { error } = await admin.from("fin_journals").update({ custom_data: custom, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", row.id);
    if (error) return dbFailure(error);
    await logChange(admin, { tenantId, objectType: "fin_journals", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "custom_data", from: row.custom_data ?? null, to: custom }] });
    return NextResponse.json({ ok: true });
  }
  if (row.status !== "draft" && row.status !== "rejected") return bad("Only a draft can be changed", 409);
  const parsed = await cleanJournal(admin, tenantId, books!, { ...row, ...body }, await tenantEntities(admin, tenantId));
  if (!parsed.ok) return bad(parsed.error, parsed.status ?? 422);
  const { error } = await admin.from("fin_journals").update({ ...parsed.header, status: "draft", reject_reason: null, last_edited_by: userId, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", row.id).in("status", ["draft", "rejected"]);
  if (error) return dbFailure(error);
  const lineErr = await replaceLines(admin, tenantId, row.id, parsed.lines);
  if (lineErr) return dbFailure(lineErr);
  await logChange(admin, { tenantId, objectType: "fin_journals", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "lines", from: row.lines.length, to: parsed.lines.length }] });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_journals");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const row = await loadJournal(admin, tenantId, (await params).id);
  if (!row) return bad("Not found", 404);
  if (row.status !== "draft" && row.status !== "rejected") return bad("Only a draft can be deleted", 409);
  const { error } = await admin.from("fin_journals").delete().eq("tenant_id", tenantId).eq("id", row.id).in("status", ["draft", "rejected"]);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_journals", objectId: row.id, objectLabel: row.ref, action: "delete", actorId: userId, actorEmail: email });
  return NextResponse.json({ ok: true });
}
