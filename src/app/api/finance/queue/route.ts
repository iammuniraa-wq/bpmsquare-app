import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { drainQueue } from "@/lib/finance/post/queue";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET -- documents waiting to post or failed, with the reason. POST { action: "drain" } posts what is waiting;
// { action: "retry", id } puts a failed row back in line and posts it.
export async function GET() {
  const ctx = await financeGuard("ledger", "fin_entries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const { data, error } = await admin.from("fin_queue").select("id, source_type, source_id, event, status, attempts, error, created_at, updated_at")
    .eq("tenant_id", tenantId).in("status", ["pending", "failed"]).order("created_at").limit(200);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const rows = (data ?? []) as { source_type: string; source_id: string }[];
  const invIds = rows.filter((r) => r.source_type === "invoice").map((r) => r.source_id);
  const { data: invs } = invIds.length ? await admin.from("invoices").select("id, ref").eq("tenant_id", tenantId).in("id", invIds) : { data: [] };
  const ref = new Map(((invs ?? []) as { id: string; ref: string }[]).map((i) => [i.id, i.ref]));
  return NextResponse.json({ rows: rows.map((r) => ({ ...r, source_ref: ref.get(r.source_id) ?? null })) });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_entries");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId } = ctx;
  const b = await readJson(req);
  if (b.action === "retry") {
    if (!isUuid(b.id)) return bad("Not found", 404);
    const { data: row } = await admin.from("fin_queue").select("id, status").eq("tenant_id", tenantId).eq("id", b.id).maybeSingle();
    if (!row) return bad("Not found", 404);
    if ((row as { status: string }).status !== "failed") return bad("Only a failed document can be retried", 409);
    const { error } = await admin.rpc("fin_queue_finish", { p_tenant: tenantId, p_id: b.id, p_status: "pending", p_entry_id: null, p_error: null });
    if (error) return dbFailure(error);
  } else if (b.action !== "drain") return bad("Unknown action", 400);
  return NextResponse.json(await drainQueue(admin, tenantId, 200));
}
