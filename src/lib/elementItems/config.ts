import { BASES, type Basis, type ComponentLine, type ComponentSet, type Confidence, type ElementItemConfig, type OperationRule } from "./types";

// Reading and checking the rule set. The set a workspace edits is stored in tenants.config.element_items; what a workspace starts from
// comes from its extension. Everything that arrives from a request is cleaned here, field by field, before it is stored, because
// the type-code pattern is run as a regular expression and the item numbers become ERP keys.

export const LIMITS = { sets: 40, lines: 80, operations: 20, types: 60, skuLen: 40, labelLen: 120, patternLen: 100, maxRate: 1_000_000 } as const;

const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9 ._\-/]*$/;
const CONFIDENCES: readonly Confidence[] = ["high", "medium", "low"];

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const id = (v: unknown, fallback: string): string => text(v, 40).replace(/[^A-Za-z0-9_\-]/g, "") || fallback;

/** A pattern that is short, compiles, has exactly one group and no nested quantifier (the shape that backtracks without end). */
export function patternProblem(p: string): string | null {
  if (p.length > LIMITS.patternLen) return `The type-code pattern is longer than ${LIMITS.patternLen} characters`;
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(p)) return "The type-code pattern has a repeat inside a repeat; make it simpler";
  try {
    const groups = new RegExp(`${p}|`).exec("")?.length ?? 0;
    if (groups !== 2) return "The type-code pattern needs exactly one group, for example -([A-Z]+)-\\d+$";
  } catch {
    return "The type-code pattern is not a valid expression";
  }
  return null;
}

export type Cleaned = { ok: true; config: ElementItemConfig } | { ok: false; error: string };

function cleanLine(raw: unknown, n: number): ComponentLine | string {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const label = text(o.label, LIMITS.labelLen);
  if (!label) return `Line ${n}: a name is needed`;
  const sku = text(o.sku, LIMITS.skuLen);
  if (sku && !SKU_RE.test(sku)) return `${label}: the item number has characters that are not allowed`;
  const basis = BASES.includes(o.basis as Basis) ? (o.basis as Basis) : null;
  if (!basis) return `${label}: choose what the quantity is per`;
  const qty = num(o.qty);
  if (qty === null || qty < 0 || qty > LIMITS.maxRate) return `${label}: the rate must be a number from 0 to ${LIMITS.maxRate.toLocaleString("en-GB")}`;
  const attr = text(o.attr, 120);
  if (basis === "attr" && !attr) return `${label}: name the schedule column`;
  const uom = text(o.uom, 20);
  if (!uom) return `${label}: a unit is needed`;
  const scrap = num(o.scrap_pct) ?? 0;
  if (scrap < 0 || scrap > 100) return `${label}: scrap is a percentage from 0 to 100`;
  const confidence = CONFIDENCES.includes(o.confidence as Confidence) ? (o.confidence as Confidence) : undefined;
  const note = text(o.note, 300);
  return {
    id: id(o.id, `l${n}`), label, sku, basis, qty, uom,
    ...(basis === "attr" ? { attr } : {}),
    ...(o.round_up === true ? { round_up: true } : {}),
    ...(scrap > 0 ? { scrap_pct: scrap } : {}),
    ...(confidence ? { confidence } : {}),
    ...(note ? { note } : {}),
  };
}

const cleanTypes = (v: unknown): string[] => {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\s]+/) : [];
  const out = [...new Set(list.map((t) => text(t, 20).toUpperCase()).filter(Boolean))];
  return out.length ? out : ["*"];
};

/** Cleans a rule set that came from a request or from storage. Anything that cannot be understood is refused with a sentence, never silently dropped. */
export function cleanConfig(raw: unknown): Cleaned {
  const o = (typeof raw === "object" && raw !== null ? raw : null) as Record<string, unknown> | null;
  if (!o) return { ok: false, error: "The rule set is empty" };
  const item_group = text(o.item_group, 60);
  if (!item_group) return { ok: false, error: "Name the item group the finished items go into" };
  const uom = text(o.uom, 20);
  if (!uom) return { ok: false, error: "Name the unit of a finished item" };
  const type_code_pattern = text(o.type_code_pattern, LIMITS.patternLen + 1);
  if (type_code_pattern) {
    const p = patternProblem(type_code_pattern);
    if (p) return { ok: false, error: p };
  }
  const types: Record<string, string> = {};
  if (typeof o.types === "object" && o.types !== null) {
    for (const [k, v] of Object.entries(o.types as Record<string, unknown>).slice(0, LIMITS.types)) {
      const code = text(k, 20).toUpperCase();
      if (code) types[code] = text(v, LIMITS.labelLen);
    }
  }
  const dim_attrs = Array.isArray(o.dim_attrs) ? o.dim_attrs.map((d) => text(d, 120)).filter(Boolean).slice(0, 3) : [];

  const setsIn = Array.isArray(o.sets) ? o.sets : [];
  if (setsIn.length > LIMITS.sets) return { ok: false, error: `At most ${LIMITS.sets} rule groups` };
  const sets: ComponentSet[] = [];
  for (const [i, s] of setsIn.entries()) {
    const so = (typeof s === "object" && s !== null ? s : {}) as Record<string, unknown>;
    const linesIn = Array.isArray(so.lines) ? so.lines : [];
    if (linesIn.length > LIMITS.lines) return { ok: false, error: `At most ${LIMITS.lines} lines in one rule group` };
    const lines: ComponentLine[] = [];
    const seen = new Set<string>();
    for (const [j, l] of linesIn.entries()) {
      const c = cleanLine(l, j + 1);
      if (typeof c === "string") return { ok: false, error: c };
      let idv = c.id; for (let k = 2; seen.has(idv); k++) idv = `${c.id}-${k}`;
      seen.add(idv);
      lines.push({ ...c, id: idv });
    }
    sets.push({ id: id(so.id, `s${i + 1}`), label: text(so.label, LIMITS.labelLen) || `Rule group ${i + 1}`, types: cleanTypes(so.types), lines });
  }

  const opsIn = Array.isArray(o.operations) ? o.operations : [];
  if (opsIn.length > LIMITS.operations) return { ok: false, error: `At most ${LIMITS.operations} operations` };
  const operations: OperationRule[] = [];
  for (const [i, p] of opsIn.entries()) {
    const po = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
    const name = text(po.name, 60);
    if (!name) return { ok: false, error: `Operation ${i + 1}: a name is needed` };
    const basis = BASES.includes(po.basis as Basis) ? (po.basis as Basis) : null;
    if (!basis) return { ok: false, error: `${name}: choose what the hours are per` };
    const hours = num(po.hours);
    if (hours === null || hours < 0 || hours > 100_000) return { ok: false, error: `${name}: hours must be a number from 0 to 100,000` };
    const attr = text(po.attr, 120);
    if (basis === "attr" && !attr) return { ok: false, error: `${name}: name the schedule column` };
    const route_group = text(po.route_group, 20);
    const resource_group = text(po.resource_group, 20);
    const note = text(po.note, 300);
    operations.push({
      id: id(po.id, `o${i + 1}`), name, types: cleanTypes(po.types), basis, hours,
      ...(basis === "attr" ? { attr } : {}), ...(route_group ? { route_group } : {}), ...(resource_group ? { resource_group } : {}), ...(note ? { note } : {}),
    });
  }

  return { ok: true, config: { item_group, uom, type_code_pattern, types, ...(dim_attrs.length ? { dim_attrs } : {}), sets, operations } };
}

/** The rule set in force for a workspace: its own saved one, else the extension's default, else none (the tab stays hidden). */
export function resolveConfig(saved: unknown, fallback: ElementItemConfig | null | undefined): { config: ElementItemConfig | null; source: "workspace" | "default" | "none" } {
  if (saved !== undefined && saved !== null) {
    const c = cleanConfig(saved);
    if (c.ok) return { config: c.config, source: "workspace" };
  }
  if (fallback) {
    const c = cleanConfig(fallback);
    if (c.ok) return { config: c.config, source: "default" };
  }
  return { config: null, source: "none" };
}
