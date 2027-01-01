import { NextResponse, type NextRequest } from "next/server";
import { dbFailure, emptyPending, financeGuard, isDate, isUuid, paging } from "@/lib/finance/server";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET every posted entry, newest first. Filters: from, to, source, account, party, q.
export async function GET(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_entries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = admin.from("fin_entries").select("id, ref, entry_date, source_type, source_id, source_ref, event, description, total, date_shifted, reverses_id, reversed_by_id", { count: "exact" }).eq("tenant_id", tenantId);
  const f = url.searchParams;
  if (isDate(f.get("from"))) q = q.gte("entry_date", f.get("from")!);
  if (isDate(f.get("to"))) q = q.lte("entry_date", f.get("to")!);
  if (f.get("source")) q = q.eq("source_type", f.get("source")!);
  const account = f.get("account");
  const party = f.get("party");
  if (isUuid(account) || isUuid(party)) {
    let lq = admin.from("fin_entry_lines").select("entry_id").eq("tenant_id", tenantId).limit(2000);
    if (isUuid(account)) lq = lq.eq("account_id", account);
    if (isUuid(party)) lq = lq.eq("party_id", party);
    const { data } = await lq;
    const ids = [...new Set(((data ?? []) as { entry_id: string }[]).map((r) => r.entry_id))];
    if (!ids.length) return NextResponse.json({ rows: [], total: 0, page, size });
    q = q.in("id", ids);
  }
  const text = (f.get("q") ?? "").replace(/[,()%]/g, " ").trim();
  if (text) q = q.or(`ref.ilike.%${text}%,source_ref.ilike.%${text}%,description.ilike.%${text}%`);
  const { data, error, count } = await q.order("entry_date", { ascending: false }).order("ref", { ascending: false }).range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, size });
}
