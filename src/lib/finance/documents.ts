import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Sheet } from "@/lib/pdf/logistics/sheet";
import { loadPayment } from "./paymentServer";
import { ageing, BUCKET_LABELS } from "./openItems";
import { money, roundTo } from "./money";

// The two receivables papers (design 8.2, 8.4): a receipt voucher and a customer statement. Plain sheets on the shared
// sheet renderer; every value is escaped there. Both read one workspace only.

const dayOf = (v: string) => new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

export async function receiptSheet(admin: SupabaseClient, tenantId: string, id: string): Promise<(Omit<Sheet, "company"> & { partyId: string; direction: string }) | null> {
  const { data } = await loadPayment(admin, tenantId, id);
  if (!data) return null;
  const p = data.payment;
  const cur = p.currency;
  return {
    partyId: p.party_id, direction: p.direction,
    title: p.direction === "out" ? "Payment advice" : "Receipt voucher", ref: p.ref,
    facts: [
      ["Date", dayOf(p.payment_date)], [p.direction === "out" ? "Paid to" : "Received from", data.party?.name ?? ""], ["Amount", money(p.amount, cur)],
      ["Method", (p.method ?? "").replaceAll("_", " ")], ["Reference", p.reference ?? ""], ["Bank", data.bank?.name ?? ""],
      ...(p.status === "reversed" ? [["Status", "Reversed"] as [string, string]] : []),
    ],
    columns: ["Document", "Date", "Allocated"],
    rows: [
      ...data.allocations.filter((a) => a.status === "active").map((a) => [a.other?.doc_ref ?? "", a.other ? dayOf(a.other.doc_date) : "", money(a.amount, cur)]),
      ...(data.on_account > 0 ? [["On account", "", money(data.on_account, cur)]] : []),
    ],
    signatures: ["Received by", "Approved by"],
  };
}

export async function statementSheet(admin: SupabaseClient, tenantId: string, accountId: string, from: string, to: string, currency: string, decimals: number): Promise<(Omit<Sheet, "company"> & { name: string }) | null> {
  const { data: acct } = await admin.from("accounts").select("id, name").eq("tenant_id", tenantId).eq("id", accountId).maybeSingle();
  if (!acct) return null;
  const { data: ar } = await admin.from("fin_accounts").select("id").eq("tenant_id", tenantId).eq("control", "ar");
  const arIds = ((ar ?? []) as { id: string }[]).map((a) => a.id);
  if (arIds.length === 0) return null;
  const base = () => admin.from("fin_entry_lines").select("entry_id, entry_date, debit, credit, description").eq("tenant_id", tenantId).in("account_id", arIds).eq("party_type", "account").eq("party_id", accountId);
  const [{ data: before }, { data: lines }] = await Promise.all([
    base().lt("entry_date", from).limit(20000),
    base().gte("entry_date", from).lte("entry_date", to).order("entry_date").order("created_at").limit(2000),
  ]);
  const opening = roundTo(((before ?? []) as { debit: number; credit: number }[]).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0), decimals);
  const rows = (lines ?? []) as { entry_id: string; entry_date: string; debit: number; credit: number; description: string | null }[];
  const { data: entries } = rows.length ? await admin.from("fin_entries").select("id, source_ref, ref").eq("tenant_id", tenantId).in("id", [...new Set(rows.map((r) => r.entry_id))]) : { data: [] };
  const refOf = new Map(((entries ?? []) as { id: string; source_ref: string | null; ref: string }[]).map((e) => [e.id, e.source_ref ?? e.ref]));
  let running = opening;
  const body = rows.map((r) => {
    running = roundTo(running + Number(r.debit) - Number(r.credit), decimals);
    return [dayOf(r.entry_date), refOf.get(r.entry_id) ?? "", r.description ?? "", Number(r.debit) ? money(r.debit, currency) : "", Number(r.credit) ? money(r.credit, currency) : "", money(running, currency)];
  });
  const age = await ageing(admin, tenantId, "ar", to, decimals);
  const mine = age.rows.find((x) => x.party_id === accountId);
  const name = (acct as { name: string }).name;
  return {
    name,
    title: "Statement of account", ref: name,
    facts: [["Period", `${dayOf(from)} – ${dayOf(to)}`], ["Opening balance", money(opening, currency)], ["Closing balance", money(running, currency)],
      ...(mine ? BUCKET_LABELS.map((b, i) => [b, money(mine.buckets[i], currency)] as [string, string]) : [])],
    columns: ["Date", "Document", "Description", "Debit", "Credit", "Balance"],
    rows: body,
    signatures: [],
  };
}
