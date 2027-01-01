import { linesFor, type EntryLine, type Ruleset } from "../engine";
import { roundTo } from "../../money";

// A receipt from a customer -> one ledger entry (design 6.2, payment.in): the bank account's ledger account takes what reached
// the bank, bank charges take the rest, receivables are credited with the whole amount and get a negative open item that
// the allocations then settle. Pure.

export type ReceiptInput = {
  partyId: string; amount: number; charges: number; bankLedgerAccountId: string; currency: string; description: string | null; decimals: number;
};

export function buildReceipt(r: ReceiptInput, set: Ruleset): { lines: EntryLine[]; items: Record<string, unknown>[] } | { error: string } {
  const amount = roundTo(r.amount, r.decimals);
  const charges = roundTo(r.charges, r.decimals);
  if (!(amount > 0)) return { error: "The amount must be more than zero" };
  if (charges < 0 || charges >= amount) return { error: "Bank charges must be less than the amount" };
  const party = { type: "account" as const, id: r.partyId };
  const built = linesFor("payment.in", [
    { key: "banked", value: roundTo(amount - charges, r.decimals), accountId: r.bankLedgerAccountId, side: "debit", description: r.description },
    { key: "charges", value: charges },
    { key: "received", value: amount, party, description: r.description },
  ], set, r.decimals);
  if ("error" in built) return built;
  return { lines: built.lines, items: [{ control: "ar", party_type: "account", party_id: r.partyId, currency: r.currency, amount: -amount, amount_base: -amount }] };
}

/** "Allocate oldest first": spread an amount over open items in the order given, never more than each one's open amount. */
export function allocateOldestFirst(amount: number, items: { id: string; open: number }[], decimals: number): { item_id: string; amount: number }[] {
  let left = roundTo(amount, decimals);
  const out: { item_id: string; amount: number }[] = [];
  for (const it of items) {
    if (left <= 0) break;
    if (!(it.open > 0)) continue;
    const take = roundTo(Math.min(left, it.open), decimals);
    if (take > 0) { out.push({ item_id: it.id, amount: take }); left = roundTo(left - take, decimals); }
  }
  return out;
}
