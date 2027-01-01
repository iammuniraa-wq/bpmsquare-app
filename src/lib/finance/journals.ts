import { roundTo } from "./money";

// A manual journal as typed, checked before it is saved (design 3.3). Pure.

export type JournalLineInput = {
  account_id: string; debit: number; credit: number; description: string | null; cost_centre_id: string | null; project_id: string | null;
  party_type: "account" | "supplier" | null; party_id: string | null; due_date: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const opt = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export function cleanJournalLines(raw: unknown, decimals: number): { ok: true; lines: JournalLineInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Lines are missing" };
  if (raw.length > 500) return { ok: false, error: "At most 500 lines" };
  const lines: JournalLineInput[] = [];
  for (const [i, r] of raw.entries()) {
    const x = (r ?? {}) as Record<string, unknown>;
    const account = opt(x.account_id);
    const debit = roundTo(Number(x.debit) || 0, decimals);
    const credit = roundTo(Number(x.credit) || 0, decimals);
    if (!account && debit === 0 && credit === 0) continue;
    if (!account) return { ok: false, error: `Line ${i + 1}: choose an account` };
    if (debit < 0 || credit < 0) return { ok: false, error: `Line ${i + 1}: amounts are above zero` };
    if ((debit > 0) === (credit > 0)) return { ok: false, error: `Line ${i + 1}: enter a debit or a credit` };
    const party_type = x.party_type === "account" || x.party_type === "supplier" ? x.party_type : null;
    const party_id = party_type ? opt(x.party_id) : null;
    lines.push({
      account_id: account, debit, credit, description: typeof x.description === "string" ? x.description.slice(0, 300) || null : null,
      cost_centre_id: opt(x.cost_centre_id), project_id: opt(x.project_id), party_type: party_id ? party_type : null, party_id, due_date: day(x.due_date),
    });
  }
  return { ok: true, lines };
}

export function journalTotals(lines: { debit: number; credit: number }[], decimals: number) {
  const debit = roundTo(lines.reduce((s, l) => s + Number(l.debit || 0), 0), decimals);
  const credit = roundTo(lines.reduce((s, l) => s + Number(l.credit || 0), 0), decimals);
  return { debit, credit, difference: roundTo(debit - credit, decimals), balanced: lines.length >= 2 && debit === credit && debit > 0 };
}
