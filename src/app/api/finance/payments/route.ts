import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, isUuid, paging, readJson } from "@/lib/finance/server";
import { recordReceipt } from "@/lib/finance/payments";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET ?direction=in|out&party_id&q&page -- receipts and payments. POST -- record a receipt (design 8.2).
export async function GET(req: NextRequest) {
  const ctx = await financeGuard("receivables", "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = admin.from("fin_payments").select("id, ref, direction, party_type, party_id, payment_date, amount, charges, method, reference, status, bank_account_id, open_item_id", { count: "exact" }).eq("tenant_id", tenantId);
  const dir = url.searchParams.get("direction");
  q = q.eq("direction", dir === "out" ? "out" : "in");
  const party = url.searchParams.get("party_id");
  if (isUuid(party)) q = q.eq("party_id", party);
  const text = (url.searchParams.get("q") ?? "").replace(/[,()%]/g, " ").trim();
  if (text) q = q.or(`ref.ilike.%${text}%,reference.ilike.%${text}%`);
  const { data, error, count } = await q.order("payment_date", { ascending: false }).order("created_at", { ascending: false }).range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const rows = (data ?? []) as { party_id: string; open_item_id: string | null }[];
  const partyIds = [...new Set(rows.map((r) => r.party_id))];
  const itemIds = rows.map((r) => r.open_item_id).filter((x): x is string => !!x);
  const [{ data: names }, { data: items }] = await Promise.all([
    partyIds.length ? admin.from("accounts").select("id, name").eq("tenant_id", tenantId).in("id", partyIds) : Promise.resolve({ data: [] }),
    itemIds.length ? admin.from("fin_open_items").select("id, open_amount").eq("tenant_id", tenantId).in("id", itemIds) : Promise.resolve({ data: [] }),
  ]);
  const name = new Map(((names ?? []) as { id: string; name: string }[]).map((n) => [n.id, n.name]));
  const open = new Map(((items ?? []) as { id: string; open_amount: number }[]).map((i) => [i.id, Math.abs(Number(i.open_amount))]));
  return NextResponse.json({
    rows: rows.map((r) => ({ ...r, party_name: name.get(r.party_id) ?? "", on_account: r.open_item_id ? open.get(r.open_item_id) ?? 0 : 0 })),
    total: count ?? 0, page, size,
  });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("receivables", "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const body = await readJson(req);
  const r = await recordReceipt(ctx.admin, ctx.tenantId, ctx.userId, ctx.email, ctx.books!.base_currency, body as never);
  if (!r.ok) return bad(r.error, r.status);
  return NextResponse.json({ id: r.id, ref: r.ref }, { status: 201 });
}
