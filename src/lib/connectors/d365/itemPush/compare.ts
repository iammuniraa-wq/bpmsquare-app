import type { BomCompare, BomLineView, PushStep } from "./types";

// Client-safe: the BOM that would be sent beside the BOM F&O holds, line by line, and the F&O numbers a send reports.

export type DiffState = "same" | "differs" | "only_here" | "only_fo";
export type DiffRow = { item: string; sending: BomLineView | null; in_fo: BomLineView | null; state: DiffState };

const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1e-6, Math.abs(a) * 1e-6);

/** One row per item number. in_fo = null (F&O not read, or no BOM there) marks every line "only here". */
export function diffBomLines(c: BomCompare): DiffRow[] {
  const held = new Map<string, BomLineView>();
  for (const l of c.in_fo ?? []) if (!held.has(l.item)) held.set(l.item, l);
  const rows: DiffRow[] = [];
  const seen = new Set<string>();
  for (const l of c.sending) {
    if (seen.has(l.item)) continue;
    seen.add(l.item);
    const other = held.get(l.item) ?? null;
    rows.push({ item: l.item, sending: l, in_fo: other, state: !other ? "only_here" : near(other.qty, l.qty) && other.uom === l.uom ? "same" : "differs" });
  }
  for (const [item, l] of held) if (!seen.has(item)) rows.push({ item, sending: null, in_fo: l, state: "only_fo" });
  return rows;
}

/** The item number and the BOM number a send created or found, for the Send tab. Null when that step did not get that far. */
export function erpNumbersOf(steps: readonly PushStep[], sku: string): { item_number: string | null; bom_id: string | null } {
  const mine = steps.filter((s) => s.sku === sku);
  const ok = (s: PushStep) => ["created", "adopted", "exists", "unchanged", "changed"].includes(s.status);
  return {
    item_number: mine.find((s) => s.step === "item" && ok(s))?.key ?? null,
    bom_id: mine.find((s) => s.step === "bom_header" && ok(s))?.key ?? null,
  };
}
