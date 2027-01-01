import { linesFor, type Amount, type EntryLine, type Ruleset } from "../engine";
import { roundTo } from "../../money";

// A supplier bill or credit -> one ledger entry (design 6.2 bill.post / bill.credit, 9.4). Pure.
// A line whose goods receipt put value on GRNI carries that value as received_cost: it clears GRNI and the rest of the line is
// price variance. Every other line goes to its expense account (or the purchase expense role).

export type BillLineIn = {
  id?: string; amount: number; vat_category: string; vat_rate: number; expense_account_id: string | null;
  cost_centre_id: string | null; project_id: string | null; description: string; received_cost?: number | null;
};
export type BillIn = {
  id: string; ref: string; kind: "bill" | "credit"; supplier_id: string; bill_date: string; due_date: string | null;
  vat_treatment: "domestic" | "import_customs" | "reverse_charge"; entity_id: string | null;
};
export type BillTotals = { net: number; vat: number; total: number; lineVat: number[] };

/** Net, VAT and what is owed to the supplier. Reverse charge and import VAT are not owed to the supplier. */
export function billTotals(lines: Pick<BillLineIn, "amount" | "vat_category" | "vat_rate">[], treatment: BillIn["vat_treatment"], vatOn: boolean, decimals: number): BillTotals {
  const lineVat = lines.map((l) => (vatOn && treatment !== "import_customs" && l.vat_category === "S" ? roundTo(l.amount * l.vat_rate / 100, decimals) : 0));
  const net = roundTo(lines.reduce((s, l) => s + Number(l.amount), 0), decimals);
  const vat = roundTo(lineVat.reduce((s, v) => s + v, 0), decimals);
  return { net, vat, total: treatment === "reverse_charge" ? net : roundTo(net + vat, decimals), lineVat };
}

export function buildBill(b: BillIn, lines: BillLineIn[], set: Ruleset, opts: { vatOn: boolean; currency: string; decimals: number; dueDays: number }):
  { event: string; lines: EntryLine[]; items: Record<string, unknown>[]; tax: Record<string, unknown>[]; totals: BillTotals } | { error: string } {
  if (!lines.length) return { error: "The bill has no lines" };
  const d = opts.decimals;
  const t = billTotals(lines, b.vat_treatment, opts.vatOn, d);
  if (!(t.total > 0)) return { error: "The bill total must be more than zero" };
  const event = b.kind === "credit" ? "bill.credit" : "bill.post";
  const side = b.kind === "credit" ? "credit" : "debit";
  const party = { type: "supplier" as const, id: b.supplier_id };
  const amounts: Amount[] = [];
  lines.forEach((l, i) => {
    const dims = { costCentreId: l.cost_centre_id, projectId: l.project_id, description: l.description.slice(0, 200) };
    const rc = Number(l.received_cost ?? 0);
    if (rc > 0) {
      amounts.push({ key: "received_cost", value: rc, ...dims }, { key: "price_variance", value: roundTo(l.amount - rc, d), ...dims });
    } else {
      amounts.push(l.expense_account_id ? { key: "expense", value: l.amount, accountId: l.expense_account_id, side, ...dims } : { key: "expense", value: l.amount, ...dims });
    }
    const v = t.lineVat[i];
    if (!v) return;
    if (b.vat_treatment === "reverse_charge") amounts.push({ key: "rc_vat_input", value: v }, { key: "rc_vat_output", value: v });
    else amounts.push({ key: "vat", value: v });
  });
  amounts.push({ key: "payable", value: t.total, party, description: b.ref });
  const built = linesFor(event, amounts, set, d);
  if ("error" in built) return built;
  const sign = b.kind === "credit" ? 1 : -1;
  const due = b.due_date ?? addDays(b.bill_date, opts.dueDays);
  const items = [{
    control: "ap", party_type: "supplier", party_id: b.supplier_id, doc_type: b.kind === "credit" ? "supplier_credit" : "supplier_bill", doc_id: b.id,
    doc_ref: b.ref, doc_date: b.bill_date, due_date: due, currency: opts.currency, amount: sign * t.total, amount_base: sign * t.total,
  }];
  const groups = new Map<string, { category: string; rate: number; base: number; vat: number }>();
  if (opts.vatOn) lines.forEach((l, i) => {
    const k = `${l.vat_category}|${l.vat_rate}`;
    const g = groups.get(k) ?? { category: l.vat_category, rate: l.vat_category === "S" ? l.vat_rate : 0, base: 0, vat: 0 };
    g.base += Number(l.amount); g.vat += t.lineVat[i];
    groups.set(k, g);
  });
  const tsign = b.kind === "credit" ? -1 : 1;
  const tax = [...groups.values()].map((g) => ({
    direction: "input", category: g.category, rate: g.rate, treatment: b.vat_treatment,
    taxable_base: tsign * roundTo(g.base, d), vat_base: tsign * roundTo(g.vat, d),
    doc_type: b.kind === "credit" ? "supplier_credit" : "supplier_bill", doc_id: b.id, doc_ref: b.ref, party_type: "supplier", party_id: b.supplier_id, entity_id: b.entity_id,
  }));
  return { event, lines: built.lines, items, tax, totals: t };
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

export type GrniPosition = { qty: number; value: number };

/** What each bill line takes off GRNI (design 9.4): its share of the value posted receipts put there for its order line,
 *  less what earlier bills took. The last quantity takes what is left, so GRNI ends at zero. Lines in bill order; two lines
 *  on one order line share it. Credits clear nothing here (a return's GRNI is settled by the supplier return itself). */
export function receivedCosts(
  lines: { purchase_order_line_id: string | null; qty: number }[], kind: BillIn["kind"],
  received: Map<string, GrniPosition>, cleared: Map<string, GrniPosition>, decimals: number,
): (number | null)[] {
  if (kind === "credit") return lines.map(() => null);
  const used = new Map<string, GrniPosition>();
  return lines.map((l) => {
    const po = l.purchase_order_line_id;
    if (!po) return null;
    const r = received.get(po);
    if (!r) return null;
    const c = cleared.get(po) ?? { qty: 0, value: 0 };
    const u = used.get(po) ?? { qty: 0, value: 0 };
    const remQty = r.qty - c.qty - u.qty;
    const remValue = roundTo(r.value - c.value - u.value, decimals);
    const qty = Number(l.qty);
    if (remQty <= 0 || remValue <= 0 || qty <= 0) return null;
    const rc = qty >= remQty ? remValue : Math.min(remValue, roundTo((qty * remValue) / remQty, decimals));
    used.set(po, { qty: u.qty + Math.min(qty, remQty), value: u.value + rc });
    return rc;
  });
}
