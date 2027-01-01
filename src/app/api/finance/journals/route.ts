import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, nextRef, paging, readJson } from "@/lib/finance/server";
import { cleanJournal, replaceLines, tenantEntities } from "@/lib/finance/journalServer";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_journals");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = admin.from("fin_journals").select("id, ref, journal_date, description, status, created_by, entry_id, created_at", { count: "exact" }).eq("tenant_id", tenantId);
  const status = url.searchParams.get("status");
  if (status) q = q.eq("status", status);
  const text = (url.searchParams.get("q") ?? "").replace(/[,()%]/g, " ").trim();
  if (text) q = q.or(`ref.ilike.%${text}%,description.ilike.%${text}%`);
  const { data, error, count } = await q.order("journal_date", { ascending: false }).order("created_at", { ascending: false }).range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, size });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_journals");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const body = await readJson(req);
  const parsed = await cleanJournal(admin, tenantId, books!, body, await tenantEntities(admin, tenantId));
  if (!parsed.ok) return bad(parsed.error, parsed.status ?? 422);
  const { data: type } = parsed.header.type_id
    ? await admin.from("fin_document_types").select("prefix").eq("tenant_id", tenantId).eq("id", parsed.header.type_id).maybeSingle()
    : { data: null };
  const ref = await nextRef(admin, tenantId, (type as { prefix?: string } | null)?.prefix ?? "JV");
  if (!ref) return bad("Could not number the journal", 500);
  const source = ["bank_statement_line", "import", "copy"].includes(String(body.source_type)) ? String(body.source_type) : "direct";
  const { data, error } = await admin.from("fin_journals").insert({
    ...parsed.header, tenant_id: tenantId, ref, currency: books!.base_currency, created_by: userId, source_type: source,
  }).select("id, ref").single();
  if (error) return dbFailure(error);
  const lineErr = await replaceLines(admin, tenantId, data.id, parsed.lines);
  if (lineErr) return dbFailure(lineErr);
  await logChange(admin, { tenantId, objectType: "fin_journals", objectId: data.id, objectLabel: data.ref, action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ id: data.id, ref: data.ref }, { status: 201 });
}
