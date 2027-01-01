import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isDate, nextRef, readJson } from "@/lib/finance/server";
import { balanced, loadJournal, replaceLines } from "@/lib/finance/journalServer";

// POST submit | approve | reject | reverse | copy. Posting and reversing run in fin_* functions, one transaction each;
// creator <> approver is enforced there (FN011), not here.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await financeGuard("ledger", "fin_journals");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, controller, books } = ctx;
  const { id, action } = await params;
  const row = await loadJournal(admin, tenantId, id);
  if (!row) return bad("Not found", 404);
  const body = await readJson(req);
  let to = row.status;

  if (action === "submit") {
    if (row.status !== "draft") return bad("Only a draft can be submitted", 409);
    if (!balanced(row.lines, books!.base_currency)) return bad("Debits and credits must be equal", 422);
    const { data: type } = row.type_id ? await admin.from("fin_document_types").select("settings").eq("tenant_id", tenantId).eq("id", row.type_id).maybeSingle() : { data: null };
    const typeApproval = ((type as { settings?: { approval?: string } } | null)?.settings?.approval) ?? "inherit";
    const approval = typeApproval === "inherit" ? books!.settings.journal_approval : typeApproval;
    if (approval === "none") {
      const { error } = await admin.rpc("fin_post_journal", { p_tenant: tenantId, p_journal_id: row.id, p_user: userId, p_controller: controller });
      if (error) return dbFailure(error);
      to = "posted";
    } else {
      const { error } = await admin.from("fin_journals").update({ status: "submitted", submitted_by: userId, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", row.id).eq("status", "draft");
      if (error) return dbFailure(error);
      to = "submitted";
    }
  } else if (action === "approve") {
    if (!controller) return bad("Only a finance controller can approve a journal", 403);
    const { error } = await admin.rpc("fin_post_journal", { p_tenant: tenantId, p_journal_id: row.id, p_user: userId, p_controller: true });
    if (error) return dbFailure(error);
    to = "posted";
  } else if (action === "reject") {
    if (!controller) return bad("Only a finance controller can reject a journal", 403);
    if (row.status !== "submitted") return bad("Only a submitted journal can be rejected", 409);
    const reason = String(body.reason ?? "").trim().slice(0, 300);
    if (!reason) return bad("Say why it is rejected");
    const { error } = await admin.from("fin_journals").update({ status: "rejected", reject_reason: reason, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", row.id).eq("status", "submitted");
    if (error) return dbFailure(error);
    to = "rejected";
  } else if (action === "reverse") {
    if (!controller) return bad("Only a finance controller can reverse a journal", 403);
    const date = isDate(body.date) ? body.date : new Date().toISOString().slice(0, 10);
    const note = String(body.note ?? "").trim().slice(0, 300);
    if (!note) return bad("Say why it is reversed");
    const { error } = await admin.rpc("fin_reverse_journal", { p_tenant: tenantId, p_journal_id: row.id, p_date: date, p_user: userId, p_note: note });
    if (error) return dbFailure(error);
    to = "reversed";
  } else if (action === "copy") {
    const { data: type } = row.type_id ? await admin.from("fin_document_types").select("prefix").eq("tenant_id", tenantId).eq("id", row.type_id).maybeSingle() : { data: null };
    const ref = await nextRef(admin, tenantId, (type as { prefix?: string } | null)?.prefix ?? "JV");
    if (!ref) return bad("Could not number the journal", 500);
    const { data, error } = await admin.from("fin_journals").insert({
      tenant_id: tenantId, ref, type_id: row.type_id, journal_date: new Date().toISOString().slice(0, 10), description: row.description, entity_id: row.entity_id,
      currency: row.currency, created_by: userId, source_type: "copy", source_id: row.id,
    }).select("id, ref").single();
    if (error) return dbFailure(error);
    const lineErr = await replaceLines(admin, tenantId, data.id, row.lines);
    if (lineErr) return dbFailure(lineErr);
    await logChange(admin, { tenantId, objectType: "fin_journals", objectId: data.id, objectLabel: data.ref, action: "create", actorId: userId, actorEmail: email });
    return NextResponse.json({ id: data.id, ref: data.ref }, { status: 201 });
  } else return bad("Not found", 404);

  await logChange(admin, { tenantId, objectType: "fin_journals", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "status", from: row.status, to }] });
  return NextResponse.json({ ok: true, status: to });
}
