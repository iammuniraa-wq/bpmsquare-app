import type {
  BomLineOut, ComponentLine, EngineElement, ElementItemConfig, ItemSpec, LeftOut, OperationRule, RouteOut, Basis,
} from "./types";

// The rule engine: one element in, one finished item with its components and its route proposal out. Pure and deterministic: the same
// element and the same rule set always give the same numbers, which is what lets the writer be idempotent (docs/design/pcbs-element-items-2026-12-07.md).
// Quantities are always PER PIECE of the finished item, because that is how a bill of materials is read in the ERP; the number of
// pieces an element has is kept beside the item (`pieces`) for the item requirement, never multiplied into the BOM.

const round = (n: number, dp: number): number => { const f = 10 ** dp; return Math.round((n + Number.EPSILON) * f) / f; };

/** The schedule column names are compared without case and without repeated spaces. */
export const attrKey = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

function attrNumber(attrs: Record<string, unknown> | null | undefined, name: string | undefined): number | null {
  if (!attrs || !name) return null;
  const want = attrKey(name);
  for (const [k, v] of Object.entries(attrs)) {
    if (attrKey(k) !== want) continue;
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/,/g, "")) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** The quantity a basis multiplies: null when the element does not carry it. `per_piece` is always 1. */
export function basisQuantity(el: EngineElement, basis: Basis, attr?: string): number | null {
  switch (basis) {
    case "per_m3": return el.volume_m3;
    case "per_m2": return el.area_m2;
    case "per_m": return el.length_m;
    case "per_t": return el.weight_t;
    case "per_piece": return 1;
    case "attr": return attrNumber(el.attrs, attr);
  }
}

/** The element's type code: its own type when the workspace names that code, else the code found inside the element number. */
export function typeCodeOf(el: Pick<EngineElement, "element_code" | "element_type">, cfg: Pick<ElementItemConfig, "type_code_pattern" | "types">): string | null {
  const own = el.element_type?.trim().toUpperCase();
  if (own && Object.prototype.hasOwnProperty.call(cfg.types, own)) return own;
  if (el.element_code && cfg.type_code_pattern) {
    try {
      const m = new RegExp(cfg.type_code_pattern).exec(el.element_code);
      if (m?.[1]) return m[1].toUpperCase();
    } catch {
      return null;
    }
  }
  return own || null;
}

/** True when a rule that names `types` applies to this type code (`*` = all). */
/** `*` is every type, a code is that type, and `!HC` leaves HC out even where `*` takes it in. */
export const appliesTo = (types: readonly string[], code: string | null): boolean => {
  const c = code === null ? null : code.toUpperCase();
  if (c !== null && types.some((t) => t.startsWith("!") && t.slice(1).toUpperCase() === c)) return false;
  return types.some((t) => t === "*" || (c !== null && t.toUpperCase() === c));
};

function computeLine(el: EngineElement, line: ComponentLine): { qty: number } | { skip: "not_carried" } | { skip: "no_basis" } {
  const base = basisQuantity(el, line.basis, line.attr);
  if (base === null) return { skip: line.basis === "attr" ? "not_carried" : "no_basis" };
  // A schedule column that is empty or zero for this element means the element does not use that component.
  if (line.basis === "attr" && base === 0) return { skip: "not_carried" };
  if (!(base > 0) || !(line.qty > 0)) return { skip: "no_basis" };
  const raw = base * line.qty;
  const qty = line.round_up ? Math.ceil(raw - 1e-9) : round(raw, 4);
  return qty > 0 ? { qty } : { skip: "no_basis" };
}

export type BomResult = { lines: BomLineOut[]; left_out: LeftOut[] };

/** The components of one element. A component that two rules both name (same item) is summed into one line. */
export function computeBom(el: EngineElement, cfg: ElementItemConfig): BomResult {
  const code = typeCodeOf(el, cfg);
  const bySku = new Map<string, BomLineOut>();
  const left: LeftOut[] = [];
  for (const set of cfg.sets) {
    if (!appliesTo(set.types, code)) continue;
    for (const line of set.lines) {
      const r = computeLine(el, line);
      if ("skip" in r) {
        // A rate that cannot be applied (no volume on the element) is said; a column the element does not carry is simply not part of it.
        if (r.skip === "no_basis") left.push({ label: line.label, sku: line.sku, qty: null, uom: line.uom, reason: `The element has no ${line.basis === "per_m3" ? "volume" : line.basis === "per_m2" ? "area" : line.basis === "per_m" ? "length" : "weight"}`, kind: "no_basis" });
        continue;
      }
      const sku = line.sku.trim();
      if (!sku) { left.push({ label: line.label, sku: "", qty: r.qty, uom: line.uom, reason: "Needs an item code from the client", kind: "needs_code" }); continue; }
      const key = sku;
      const cur = bySku.get(key);
      if (cur) { cur.qty = round(cur.qty + r.qty, 4); continue; }
      bySku.set(key, { sku, label: line.label, qty: r.qty, uom: line.uom, scrap_pct: line.scrap_pct ?? 0, confidence: line.confidence ?? "high", ...(line.note ? { note: line.note } : {}) });
    }
  }
  return { lines: [...bySku.values()], left_out: left };
}

const opApplies = (op: OperationRule, code: string | null) => appliesTo(op.types, code);

/** The proposed route of one element: one row per operation that applies, hours = basis quantity x hours. */
export function computeRoute(el: EngineElement, cfg: ElementItemConfig): RouteOut[] {
  const code = typeCodeOf(el, cfg);
  const out: RouteOut[] = [];
  for (const op of cfg.operations) {
    if (!opApplies(op, code)) continue;
    const base = basisQuantity(el, op.basis, op.attr);
    if (base === null || !(base > 0) || !(op.hours > 0)) continue;
    out.push({ name: op.name, hours: round(base * op.hours, 2), route_group: op.route_group ?? null, resource_group: op.resource_group ?? null });
  }
  return out;
}

/** "3540 x 5480 x 250 mm" from the configured height, width and thickness columns (metres), or null when the element lacks them. */
export function dimsText(el: EngineElement, cfg: Pick<ElementItemConfig, "dim_attrs">): string | null {
  if (!cfg.dim_attrs?.length) return null;
  const parts = cfg.dim_attrs.map((a) => attrNumber(el.attrs, a));
  if (parts.some((p) => p === null || !(p > 0))) return null;
  return `${parts.map((p) => Math.round((p as number) * 1000)).join(" x ")} mm`;
}

/** The finished item of an element: its number is the element number, its components and route are computed. null = no element number. */
export function buildItem(el: EngineElement, cfg: ElementItemConfig): ItemSpec | null {
  const sku = el.element_code?.trim();
  if (!sku) return null;
  const bom = computeBom(el, cfg);
  const dims = dimsText(el, cfg);
  return {
    sku,
    name: (dims ? `${sku} (${dims})` : sku).slice(0, 200),
    category: cfg.item_group,
    uom: cfg.uom,
    type_code: typeCodeOf(el, cfg),
    pieces: el.qty,
    lines: bom.lines,
    left_out: bom.left_out,
    route: computeRoute(el, cfg),
  };
}
