import type { Confidence, ExtractItem, ExtractGroup } from "./types";
import { SPEC_LABEL, SPEC_UNIT, type Evidence, type SheetRead, type SpecField } from "./sheetTypes";

// The sheet reading as the rows of "Everything read": one row per value, each with the page, the words as printed and who read it. Pure.

const conf = (e: Evidence): Confidence => (e.origin === "text" || e.origin === "user" ? "high" : e.verified ? "medium" : "low");
const why = (e: Evidence): string => (e.origin === "text" ? "Read from the text of the sheet" : e.origin === "user" ? "Entered by a person" : e.verified ? "Read by the model; the quoted words are in the sheet" : "Read by the model; the quoted words were not found in the sheet text");

function row(group: ExtractGroup, key: string, text: string, value: Record<string, unknown>, e: Evidence): ExtractItem {
  return { group, key, text, value, source: { page: e.page, ...(e.sheet ? { layout: e.sheet } : {}), quote: e.quote.slice(0, 300), ...(e.region ? { region: [...e.region] } : {}), origin: e.origin }, confidence: conf(e), reason: why(e) };
}

export function sheetItems(read: SheetRead): ExtractItem[] {
  const out: ExtractItem[] = [];
  for (const p of read.pages) {
    for (const [k, v] of Object.entries(p.title)) if (v) out.push(row("title", `title.${k}`, v.value, { value: v.value }, v.evidence));
    for (const r of p.revisions) out.push(row("title", `revision ${r.rev}`, [r.rev, r.date, r.description].filter(Boolean).join("  "), { rev: r.rev, date: r.date, description: r.description, by: r.by }, r.evidence));
    for (const [k, v] of Object.entries(p.spec)) {
      if (!v) continue;
      const f = k as SpecField;
      const unit = SPEC_UNIT[f];
      out.push(row("table", `spec.${k}`, `${SPEC_LABEL[f]}: ${v.value}${unit ? ` ${unit}` : ""}`, { value: v.value, ...(unit ? { unit } : {}) }, v.evidence));
    }
    for (const c of p.catalogue) out.push(row("table", `catalogue${c.no ? ` ${c.no}` : ""}`, `${c.text}: ${c.qty} ${c.unit}`, { no: c.no, text: c.text, qty: c.qty, unit: c.unit }, c.evidence));
    for (const r of p.rebar?.rows ?? []) out.push(row("table", `rebar ${r.mark ?? ""}`.trim(), `${r.qty} x T${r.dia_mm}, ${r.length_mm} mm, ${r.weight_kg} kg`, { mark: r.mark, dia_mm: r.dia_mm, qty: r.qty, length_mm: r.length_mm, weight_kg: r.weight_kg }, r.evidence));
    if (p.rebar?.total) out.push(row("table", "rebar total", `${p.rebar.total.value} kg`, { value: p.rebar.total.value, unit: "kg" }, p.rebar.total.evidence));
    for (const m of p.mesh) out.push(row("table", "mesh", m.text, { text: m.text, dia_mm: m.dia_mm, spacing_mm: m.spacing_mm, ref: m.ref }, m.evidence));
    for (const n of p.notes) out.push({ group: "not_read", key: `page ${p.page}`, text: n, value: {}, source: { page: p.page, origin: "text" }, confidence: "low", reason: "Looked like data but could not be read" });
  }
  for (const m of read.misses) out.push({ group: "not_read", key: "missing", text: m, value: {}, source: {}, confidence: "low", reason: "Not found by the text reading" });
  return out;
}

export function sheetCoverage(read: SheetRead, items: readonly ExtractItem[]): { total: number; read: number; counted: number; groups: Record<string, number> } {
  const groups: Record<string, number> = {};
  for (const it of items) groups[it.group] = (groups[it.group] ?? 0) + 1;
  return { total: items.length, read: items.filter((i) => i.group !== "not_read").length, counted: 0, groups };
}
