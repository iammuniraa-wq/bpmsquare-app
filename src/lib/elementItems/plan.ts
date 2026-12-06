import type { BomLineOut, ItemSpec, LeftOut, RouteOut } from "./types";

// The pure half of "Create items and BOM": which element becomes which item, what differs from what is already in the database, and how the
// preview is summarised. No database here, so every rule is a plain test.

/** The element numbers are the item numbers, so one number is one item: the first row of a code wins and the repeats are counted. */
export function dedupeByCode<T extends { element_code: string | null }>(rows: readonly T[]): { rows: T[]; duplicates: number; noCode: number } {
  const seen = new Set<string>();
  const out: T[] = [];
  let duplicates = 0, noCode = 0;
  for (const r of rows) {
    const code = r.element_code?.trim();
    if (!code) { noCode++; continue; }
    if (seen.has(code)) { duplicates++; continue; }
    seen.add(code);
    out.push(r);
  }
  return { rows: out, duplicates, noCode };
}

export type ExistingLine = { id: string; component_id: string; qty: number; uom: string | null; scrap_pct: number };
export type DesiredLine = { component_id: string; qty: number; uom: string; scrap_pct: number; sort_order: number };
export type BomDiff = { insert: DesiredLine[]; update: { id: string; to: DesiredLine }[]; remove: string[]; same: number };

const near = (a: number, b: number) => Math.abs(a - b) < 0.00005;

/** What it takes to turn the lines that exist into the lines the rules give: add, change, remove. Nothing else is touched. */
export function diffBom(existing: readonly ExistingLine[], desired: readonly DesiredLine[]): BomDiff {
  const have = new Map(existing.map((l) => [l.component_id, l]));
  const want = new Set(desired.map((d) => d.component_id));
  const out: BomDiff = { insert: [], update: [], remove: existing.filter((l) => !want.has(l.component_id)).map((l) => l.id), same: 0 };
  for (const d of desired) {
    const cur = have.get(d.component_id);
    if (!cur) out.insert.push(d);
    else if (!near(cur.qty, d.qty) || (cur.uom ?? "") !== d.uom || !near(cur.scrap_pct, d.scrap_pct)) out.update.push({ id: cur.id, to: d });
    else out.same++;
  }
  return out;
}

export type ExistingItem = { name: string | null; category: string | null; uom: string | null };

/** create = no product with that number; update = the product or its components or its route differ; unchanged = nothing to write. */
export function classify(spec: Pick<ItemSpec, "name" | "category" | "uom">, existing: ExistingItem | null, bom: BomDiff, routeChanged: boolean): "create" | "update" | "unchanged" {
  if (!existing) return "create";
  const headerSame = (existing.name ?? "") === spec.name && (existing.category ?? "") === spec.category && (existing.uom ?? "") === spec.uom;
  return headerSame && !routeChanged && bom.insert.length === 0 && bom.update.length === 0 && bom.remove.length === 0 ? "unchanged" : "update";
}

export const sameRoute = (a: readonly RouteOut[] | null | undefined, b: readonly RouteOut[]): boolean =>
  JSON.stringify((a ?? []).map((r) => [r.name, r.hours, r.route_group ?? null, r.resource_group ?? null])) === JSON.stringify(b.map((r) => [r.name, r.hours, r.route_group ?? null, r.resource_group ?? null]));

export type TypeSummary = { type_code: string; elements: number; pieces: number; components: number; hours_per_piece: number; create: number; update: number; unchanged: number };

export function summariseByType(rows: readonly { spec: ItemSpec; action: "create" | "update" | "unchanged" | "locked" }[]): TypeSummary[] {
  const by = new Map<string, TypeSummary>();
  for (const r of rows) {
    const code = r.spec.type_code ?? "-";
    const s = by.get(code) ?? { type_code: code, elements: 0, pieces: 0, components: 0, hours_per_piece: 0, create: 0, update: 0, unchanged: 0 };
    s.elements++;
    s.pieces += r.spec.pieces;
    s.components += r.spec.lines.length;
    s.hours_per_piece += r.spec.route.reduce((t, o) => t + o.hours, 0);
    if (r.action === "create") s.create++;
    else if (r.action === "update") s.update++;
    else s.unchanged++;
    by.set(code, s);
  }
  return [...by.values()].map((s) => ({ ...s, hours_per_piece: s.elements ? Math.round((s.hours_per_piece / s.elements) * 10) / 10 : 0 })).sort((a, b) => b.elements - a.elements || a.type_code.localeCompare(b.type_code));
}

export type MissingComponent = { key: string; label: string; sku: string; elements: number; reason: string; kind: "needs_code" | "not_in_bpm" };

/** The components that cannot be written, counted per component: those the client has no item number for, and those not in the workspace yet. */
export function missingComponents(rows: readonly { spec: ItemSpec; not_in_bpm: readonly string[] }[]): MissingComponent[] {
  const out = new Map<string, MissingComponent>();
  const bump = (m: Omit<MissingComponent, "elements">) => { const cur = out.get(m.key); if (cur) cur.elements++; else out.set(m.key, { ...m, elements: 1 }); };
  for (const r of rows) {
    for (const l of r.spec.left_out) {
      if (l.kind === "needs_code") bump({ key: `code:${l.label}`, label: l.label, sku: "", reason: l.reason, kind: "needs_code" });
    }
    for (const sku of r.not_in_bpm) {
      const label = r.spec.lines.find((x) => x.sku === sku)?.label ?? sku;
      bump({ key: `sku:${sku}`, label, sku, reason: "Not in BPMSquare yet. Sync its item group from Dynamics first.", kind: "not_in_bpm" });
    }
  }
  return [...out.values()].sort((a, b) => b.elements - a.elements || a.label.localeCompare(b.label));
}

export type { BomLineOut, LeftOut };
