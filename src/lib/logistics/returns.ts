// How much of a shipped or received line can still go back. Pure.

export type Returnable = { line_id: string; product_id: string; qty: number; qty_base: number; uom: string | null; done_base: number };
export type ReturnLine = { line_id: string; product_id: string; qty: number; qty_base: number; uom: string | null };

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** What is left of a line, in the line's unit. `qty_base` is what was shipped or received. */
export function leftToReturn(l: Returnable): number {
  if (l.qty_base <= 0) return 0;
  return Math.max(0, r4(((l.qty_base - l.done_base) * l.qty) / l.qty_base));
}

/** The asked quantities as base quantities, refused when one is more than is left. */
export function planReturn(lines: Returnable[], asked: { line_id: string; qty: number }[]): { ok: true; lines: ReturnLine[] } | { ok: false; error: string } {
  const byId = new Map(lines.map((l) => [l.line_id, l]));
  const out: ReturnLine[] = [];
  const seen = new Set<string>();
  for (const a of asked) {
    const l = byId.get(a.line_id);
    if (!l) return { ok: false, error: "A line is not part of this record" };
    if (seen.has(a.line_id)) return { ok: false, error: "A line is named twice" };
    seen.add(a.line_id);
    if (!Number.isFinite(a.qty) || a.qty < 0) return { ok: false, error: "Enter a quantity" };
    if (a.qty === 0) continue;
    if (a.qty > leftToReturn(l)) return { ok: false, error: `Only ${leftToReturn(l)} can still be returned` };
    out.push({ line_id: l.line_id, product_id: l.product_id, qty: a.qty, qty_base: r4((a.qty * l.qty_base) / l.qty), uom: l.uom });
  }
  return out.length ? { ok: true, lines: out } : { ok: false, error: "Enter a quantity to return" };
}
