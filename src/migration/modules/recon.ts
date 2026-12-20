import { minus, same, sum } from "../engine/decimal";

// The sign-off of a module that has a sub-ledger: what the open invoices add up to must equal what the GL holds on the control accounts.
// Always compared in the company currency (the ledger balances carry no other). Per currency only where the GL figure of that currency was typed in.

export type ArInvoice = { currency: string | null; amount: number; lcy: number };
export type GlLine = { account: string; debit: number; credit: number };
export type Accepted = { reason: string; by: string | null; at: string; difference: number };

export type ReconInput = {
  invoices: readonly ArInvoice[];
  /** false: no invoice has been checked yet. */
  invoicesKnown: boolean;
  gl: readonly GlLine[];
  glKnown: boolean;
  /** The receivables accounts of the posting profiles. */
  control: readonly string[];
  companyCurrency: string | null;
  /** GL balance of a control account in one currency, typed from the trial balance. Optional. */
  glByCurrency: Record<string, number>;
  accepted: Accepted | null;
};
export type ReconLine = { currency: string; ar: number; gl: number | null; difference: number | null; state: "matched" | "differs" | "no_gl" };
export type Recon = {
  currency: string | null;
  total: { ar: number; gl: number; difference: number; matched: boolean };
  lines: ReconLine[];
  control: string[];
  /** What the sign-off accepts as the gap: the total difference and every differing currency. */
  gap: number;
  can_sign: boolean;
  why_not: string | null;
};

const key = (s: string): string => s.trim().toLowerCase();
export const MIN_REASON = 8;

export function reconcile(i: ReconInput): Recon {
  const control = [...new Set(i.control.map((c) => c.trim()).filter(Boolean))];
  const mine = new Set(control.map(key));
  const arTotal = sum(i.invoices.map((x) => x.lcy));
  const glNet = sum(i.gl.filter((g) => mine.has(key(g.account))).map((g) => minus(g.debit, g.credit)));
  const difference = minus(arTotal, glNet);

  const by = new Map<string, number>();
  for (const x of i.invoices) by.set(x.currency?.trim().toUpperCase() || i.companyCurrency || "?", sum([by.get(x.currency?.trim().toUpperCase() || i.companyCurrency || "?"), x.amount]));
  const lines: ReconLine[] = [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, ar]) => {
    const typed = i.glByCurrency[currency];
    if (typed === undefined || !Number.isFinite(typed)) return { currency, ar, gl: null, difference: null, state: "no_gl" as const };
    const d = minus(ar, typed);
    return { currency, ar, gl: typed, difference: d, state: same(ar, typed) ? ("matched" as const) : ("differs" as const) };
  });
  const matched = same(arTotal, glNet);
  const gap = sum([matched ? 0 : Math.abs(difference), ...lines.filter((l) => l.state === "differs").map((l) => Math.abs(l.difference ?? 0))]);

  let why: string | null = null;
  if (!control.length) why = "Approve the customer posting profiles first: they name the receivables accounts.";
  else if (!i.invoicesKnown) why = "Check the open invoices first.";
  else if (!i.glKnown) why = "Load the ledger balances first.";
  else if (gap > 0) {
    const ok = i.accepted && i.accepted.reason.trim().length >= MIN_REASON && same(i.accepted.difference, gap);
    if (!ok) why = "The difference must be fixed, or accepted with a reason.";
  }
  return { currency: i.companyCurrency, total: { ar: arTotal, gl: glNet, difference, matched }, lines, control, gap, can_sign: why === null, why_not: why };
}
