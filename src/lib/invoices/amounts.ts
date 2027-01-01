import { computeVatTotals, fromHalalas } from "@/lib/einvoicing/totals";
import type { EinvoiceLineInput } from "@/lib/einvoicing/rules";

// The one place that says what an invoice is worth (design 8.1). Without VAT the amount owed is the stored total: today's
// behaviour for every workspace without e-invoicing or Finance VAT, pinned by amounts.test.ts (a header discount is kept on
// the row but has never reduced the balance there). With VAT the figures are the e-invoice's own (computeVatTotals).

export type AmountsInvoice = {
  total: number | null;
  discount_type?: string | null; discount_pct?: number | null; discount_fixed?: number | null;
  retention_held?: number | null; advance_recovered?: number | null;
};
export type AmountsLine = Pick<EinvoiceLineInput, "amount" | "vat_category" | "vat_rate"> & Partial<EinvoiceLineInput>;
export type InvoiceAmounts = {
  net: number; discount: number; taxable: number; vat: number; gross: number; retention: number; advanceRecovered: number; receivable: number;
  groups: { category: string | null; rate: number | null; taxable: number; vat: number }[];
  /** Each line's share of the taxable amount after the header discount, in line order. */
  perLine: number[];
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** Retention and advance recovered can never exceed what the invoice is worth, nor go below zero (security review
 *  2027-01-01: a value typed past the total would have posted a negative receivable). The database checks it too (0323). */
export function clampDeductions(base: number, retentionIn: unknown, advanceIn: unknown): { retention: number; advanceRecovered: number } {
  const cap = Math.max(0, Number(base) || 0);
  const retention = Math.min(Math.max(0, Number(retentionIn ?? 0) || 0), cap);
  const advanceRecovered = Math.min(Math.max(0, Number(advanceIn ?? 0) || 0), r2(cap - retention));
  return { retention: r2(retention), advanceRecovered: r2(advanceRecovered) };
}

export function invoiceAmounts(invoice: AmountsInvoice, lines: AmountsLine[], opts: { vat: boolean }): InvoiceAmounts {
  if (!opts.vat) {
    const total = Number(invoice.total ?? 0);
    const { retention, advanceRecovered } = clampDeductions(total, invoice.retention_held, invoice.advance_recovered);
    return {
      net: total, discount: 0, taxable: total, vat: 0, gross: total, retention, advanceRecovered, receivable: r2(total - retention - advanceRecovered),
      groups: [{ category: null, rate: null, taxable: total, vat: 0 }], perLine: lines.map((l) => Number(l.amount ?? 0)),
    };
  }
  const t = computeVatTotals(
    { discount_type: (invoice.discount_type ?? "pct") as never, discount_pct: invoice.discount_pct ?? 0, discount_fixed: invoice.discount_fixed ?? 0 },
    lines.map((l) => ({ description: "", qty: 1, rate: l.amount, ...l }) as EinvoiceLineInput),
  );
  const net = fromHalalas(t.subtotal);
  const discount = fromHalalas(t.discount);
  // The discount spread over lines by their net, the last line taking the rounding (the same rule computeVatTotals uses per group).
  const cents = lines.map((l) => Math.round(Number(l.amount ?? 0) * 100));
  const sub = cents.reduce((a, b) => a + b, 0);
  let left = t.discount;
  const perLine = cents.map((c, i) => {
    const share = i === cents.length - 1 ? left : sub === 0 ? 0 : Math.round((t.discount * c) / sub);
    left -= share;
    return fromHalalas(c - share);
  });
  const gross = fromHalalas(t.grandTotal);
  const { retention, advanceRecovered } = clampDeductions(gross, invoice.retention_held, invoice.advance_recovered);
  return {
    net, discount, taxable: fromHalalas(t.taxableTotal), vat: fromHalalas(t.vatTotal), gross, retention, advanceRecovered,
    receivable: r2(gross - retention - advanceRecovered),
    groups: t.groups.map((g) => ({ category: g.category, rate: g.rate, taxable: fromHalalas(g.taxable), vat: fromHalalas(g.vat) })),
    perLine,
  };
}
