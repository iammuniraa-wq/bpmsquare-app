import type { Evidence, RebarRow, Cited } from "./sheetTypes";

// A rebar bending schedule drawn as one table entity (ACAD_TABLE). The cells that hold the weights are formulas in the drawing program and are
// stored empty, so what the file really holds is mark, diameter, quantity and the bending shape A to D. The length is the sum of the shape
// legs, the unit weight is the diameter squared over 162.2 (steel at 7850 kg/m3) and the weight is quantity times length times unit weight,
// rounded to 0.01 kg as the printed schedule does. A weight, length or unit weight the table does store is used as stored. Pure.

const norm = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const num = (s: string | undefined): number | null => {
  const t = (s ?? "").replace(/,/g, "").trim();
  return /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : null;
};
const r = (n: number, dp: number): number => { const f = 10 ** dp; return Math.round(n * f) / f; };

export type RebarTable = { rows: RebarRow[]; total: Cited<number> | null; rejected: string[] };

/** The schedule in a table's cells, or null when the table is not one (no MARK, DIA and QTY header). `evidence` builds the evidence for a quoted row. */
export function readRebarTable(cells: readonly (readonly string[])[], evidence: (quote: string) => Evidence): RebarTable | null {
  const head = cells.findIndex((row) => { const n = row.map(norm); return n.includes("MARK") && n.some((c) => c.startsWith("DIA")) && n.some((c) => c === "QTY" || c === "QUANTITY"); });
  if (head < 0) return null;
  const h = cells[head].map(norm);
  const col = (re: RegExp): number => h.findIndex((c) => re.test(c));
  const c = { mark: col(/^MARK/), dia: col(/^DIA/), qty: col(/^(QTY|QUANTITY)$/), length: col(/^LENGTH/), unit: col(/^UNITW/), weight: col(/^WEIGHT$/) };
  const shape = h.map((x, i) => (/^[A-F]$/.test(x) ? i : -1)).filter((i) => i >= 0);
  const rows: RebarRow[] = [];
  const rejected: string[] = [];
  let total: Cited<number> | null = null;
  for (const row of cells.slice(head + 1)) {
    const joined = row.join(" ").replace(/\s+/g, " ").trim();
    if (/TOTAL\s*WEIGHT/i.test(joined)) {
      const v = row.map((x) => num(x)).find((x) => x !== null) ?? null;
      if (v !== null) total = { value: v, evidence: evidence(joined) };
      continue;
    }
    if (joined === "") continue;
    const dia = num(row[c.dia]), qty = num(row[c.qty]);
    const legs = shape.map((i) => num(row[i]) ?? 0);
    const legSum = legs.reduce((a, b) => a + b, 0);
    const length = (c.length >= 0 ? num(row[c.length]) : null) ?? (legSum > 0 ? legSum : null);
    if (dia === null || qty === null || length === null || dia <= 0 || qty <= 0) {
      if (dia !== null || qty !== null) rejected.push(joined.slice(0, 200));
      continue;
    }
    const exact = ((dia * dia) / 162.2) * (length / 1000);
    const stated = c.unit >= 0 ? num(row[c.unit]) : null;
    const unit = stated ?? exact;
    const weight = (c.weight >= 0 ? num(row[c.weight]) : null) ?? r(qty * unit, 2);
    const mark = (c.mark >= 0 ? row[c.mark] : "").trim() || null;
    const how = legSum > 0 && (c.length < 0 || num(row[c.length]) === null) ? ` (${legs.join("+")} = ${length} mm)` : "";
    rows.push({ mark, dia_mm: dia, qty, length_mm: length, unit_wt_kg: r(stated ?? exact, 3), weight_kg: weight, shape: legs, evidence: evidence(`Mark ${mark ?? "-"}: Ø${dia} x ${qty}${how}, ${weight} kg`) });
  }
  return { rows, total, rejected };
}
