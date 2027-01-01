import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser, createAdminSupabase } from "@/lib/supabase-server";
import { logChange } from "@/lib/changeLog";
import { getTenantCurrency } from "@/lib/tenant";
import { formatMoney } from "@/lib/currency";
import { emitInvoicePaid } from "@/lib/events/emitters";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeVatTotals, fromHalalas } from "@/lib/einvoicing/totals";
import { invoiceFinance } from "@/lib/finance/invoiceLink";
import { recordReceipt } from "@/lib/finance/payments";
import { drainQueue } from "@/lib/finance/post/queue";
import { booksBlock, financeGuard } from "@/lib/finance/server";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const { id } = await params;
  const { data, error } = await supabase
    .from("invoice_payments")
    .select("*")
    .eq("invoice_id", id)
    .eq("tenant_id", tenantId)
    .order("paid_on", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId, userId;
  try {
    ({ supabase, tenantId, userId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const { id } = await params;
  const body = await request.json();
  const amount = parseFloat(body.amount);
  if (!amount || amount <= 0) {
    return NextResponse.json({ error: "amount is required and must be positive" }, { status: 400 });
  }

  const { data: invoice } = await supabase.from("invoices").select("ref, status, total").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (invoice.status === "draft" || invoice.status === "cancelled") {
    return NextResponse.json({ error: `Cannot record a payment against a ${invoice.status} invoice` }, { status: 409 });
  }

  // Finance workspace: the money is a receipt, posted and allocated to this invoice (docs/design/finance.md 8.2). The answer
  // keeps the old shape (the updated invoice).
  const admin = createAdminSupabase();
  const fin = await invoiceFinance(admin, tenantId);
  if (fin.on && fin.baseCurrency) {
    // A receipt posts to the ledger: the same Receivables access the Finance receipts route asks for (security review
    // 2027-01-01). A workspace without books kept here takes the plain path below, as before.
    const ctx = await financeGuard("receivables", "fin_payments");
    if (ctx instanceof NextResponse) return ctx;
    const blocked = booksBlock(ctx);
    if (blocked) return blocked;
    return receiptForInvoice(admin, tenantId, userId, id, fin.baseCurrency, body);
  }

  const { error: payErr } = await supabase.from("invoice_payments").insert({
    tenant_id: tenantId,
    invoice_id: id,
    amount,
    paid_on: body.paid_on || new Date().toISOString().slice(0, 10),
    method: body.method || null,
    reference: body.reference || null,
    note: body.note || null,
    created_by: userId,
  });
  if (payErr) return NextResponse.json({ error: payErr.message }, { status: 500 });

  const { data: payments } = await supabase.from("invoice_payments").select("amount").eq("invoice_id", id);
  const paidAmount = (payments ?? []).reduce((s, p) => s + (p.amount ?? 0), 0);
  const payable = await payableTotal(supabase, tenantId, id, invoice.total);
  const newStatus = paidAmount >= payable ? "paid" : paidAmount > 0 ? "partial" : invoice.status;

  const { data: updated, error: updErr } = await supabase
    .from("invoices")
    .update({ paid_amount: paidAmount, status: newStatus })
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .select("*")
    .single();

  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });

  const [user, cur] = await Promise.all([getAuthUser(), getTenantCurrency()]);
  const changes: { field: string; from: unknown; to: unknown }[] = [
    { field: "Payment recorded", from: null, to: `${formatMoney(amount, cur, {})} on ${body.paid_on || new Date().toISOString().slice(0, 10)}${body.method ? ` via ${body.method}` : ""}` },
  ];
  if (newStatus !== invoice.status) changes.push({ field: "status", from: invoice.status, to: newStatus });
  await logChange(supabase, {
    tenantId, objectType: "invoices", objectId: id, objectLabel: invoice.ref,
    action: "update", actorId: user?.id, actorEmail: user?.email, changes,
  });

  if (newStatus === "paid" && invoice.status !== "paid") {
    const row = updated as { account_id: string; contact_id?: string | null };
    await emitInvoicePaid(tenantId, { invoiceId: id, ref: invoice.ref, total: invoice.total, accountId: row.account_id, contactId: row.contact_id, actorId: user?.id });
  }

  return NextResponse.json(updated, { status: 201 });
}

// A Saudi e-invoice (it holds a counter number) stores its total before VAT; the customer owes the total with VAT, worked
// out exactly as the e-invoice itself is (computeVatTotals). Any other invoice is paid against its stored total.
async function payableTotal(supabase: SupabaseClient, tenantId: string, id: string, total: number): Promise<number> {
  const { data: inv, error } = await supabase.from("invoices").select("einvoice_seq, discount_type, discount_pct, discount_fixed").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  const row = inv as { einvoice_seq: number | null; discount_type: string | null; discount_pct: number | null; discount_fixed: number | null } | null;
  if (error || !row || row.einvoice_seq == null) return total;
  const { data: lines } = await supabase.from("invoice_lines").select("amount, vat_category, vat_rate, vat_exemption_reason").eq("invoice_id", id).eq("tenant_id", tenantId);
  const totals = computeVatTotals(row as never, (lines ?? []) as never);
  return fromHalalas(totals.grandTotal);
}

async function receiptForInvoice(admin: SupabaseClient, tenantId: string, userId: string, invoiceId: string, currency: string, body: Record<string, unknown>) {
  const itemOf = async () => {
    const { data } = await admin.from("fin_open_items").select("id, open_amount, party_id").eq("tenant_id", tenantId).in("doc_type", ["invoice", "debit_note"]).eq("doc_id", invoiceId).eq("status", "open").maybeSingle();
    return data as { id: string; open_amount: number; party_id: string } | null;
  };
  let item = await itemOf();
  if (!item) {
    // Just issued: post what is waiting, then look again.
    await drainQueue(admin, tenantId, 50);
    item = await itemOf();
  }
  const { data: inv } = await admin.from("invoices").select("account_id").eq("id", invoiceId).eq("tenant_id", tenantId).maybeSingle();
  if (!inv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!item) return NextResponse.json({ error: "This invoice is not posted yet or is already paid. See Finance > Overview." }, { status: 409 });
  const amount = Number(body.amount);
  const user = await getAuthUser();
  const r = await recordReceipt(admin, tenantId, userId, user?.email ?? null, currency, {
    party_id: (inv as { account_id: string }).account_id, payment_date: body.paid_on, amount, method: methodOf(body.method),
    reference: body.reference, note: body.note, bank_account_id: body.bank_account_id, source_type: "invoice", source_id: invoiceId,
    allocations: [{ item_id: item.id, amount: Math.min(amount, Number(item.open_amount)) }],
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  const { data: updated } = await admin.from("invoices").select("*").eq("id", invoiceId).eq("tenant_id", tenantId).single();
  return NextResponse.json(updated, { status: 201 });
}

/** The old free-text method mapped onto a receipt's method list. */
function methodOf(v: unknown): string {
  const t = typeof v === "string" ? v.toLowerCase() : "";
  if (t.includes("cheque") || t.includes("check")) return "cheque";
  if (t.includes("cash")) return "cash";
  if (t.includes("card")) return "card";
  if (t.includes("bank") || t.includes("transfer") || t.includes("wire")) return "bank_transfer";
  return t ? "other" : "bank_transfer";
}
