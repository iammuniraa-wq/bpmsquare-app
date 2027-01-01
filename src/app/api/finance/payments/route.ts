import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, isUuid, paging, paymentArea, readJson } from "@/lib/finance/server";
import { recordReceipt, recordSupplierPayment } from "@/lib/finance/payments";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET ?direction=in|out&party_id&q&page -- receipts (Receivables) and supplier payments (Payables). POST -- record either one
// (design 8.2, 9.6); `direction: "out"` is a supplier payment and needs the Payables area.
export async function GET(req: NextRequest) {
  const ctx = await financeGuard(["receivables", "payables"], "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  const dir = url.searchParams.get("direction") === "out" ? "out" : "in";
  if (!ctx.areas.includes(paymentArea(dir))) return bad("No access to Finance", 403);
  let q = admin.from("fin_payments").select("id, ref, direction, party_type, party_id, payment_date, amount, charges, method, reference, status, bank_account_id, open_item_id", { count: "exact" }).eq("tenant_id", tenantId);
  q = q.eq("direction", dir);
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
    partyIds.length ? admin.from(dir === "out" ? "suppliers" : "accounts").select("id, name").eq("tenant_id", tenantId).in("id", partyIds) : Promise.resolve({ data: [] }),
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
  const ctx = await financeGuard(["receivables", "payables"], "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const body = await readJson(req);
  const out = body.direction === "out";
  if (!ctx.areas.includes(out ? "payables" : "receivables")) return bad("No access to Finance", 403);
  const r = await (out ? recordSupplierPayment : recordReceipt)(ctx.admin, ctx.tenantId, ctx.userId, ctx.email, ctx.books!.base_currency, body as never);
  if (!r.ok) return bad(r.error, r.status);
  return NextResponse.json({ id: r.id, ref: r.ref }, { status: 201 });
}
