import { lineCost } from "@/lib/estimator/overrides";
import { roundQty } from "@/lib/estimator/compute";
import { roundHalfAway } from "@/lib/estimator/formula";
import { costPerUnit, isUuid, rateFromCost, round2, round4, sumPerUnit, type EstLine, type OutputCost } from "@/lib/tender/estimates/rules";

// Rate worksheet (docs/design/rate-worksheet.md): one BOQ line's rate built from resources. PURE: the screen, the routes and the
// tests share these rules, so the figures a person sees while typing are the figures the server stores and applies.
//
// No table of its own. A worksheet IS a tender estimate with no template (estimates.opportunity_id set, template_id null,
// custom_data.rate_worksheet naming the BOQ line), and each resource is a hand-made estimate line. The person works per ONE BOQ unit;
// the stored line holds the quantity for the WHOLE BOQ line (per unit x BOQ quantity), so the existing link ("whole estimate, spread
// over the BOQ quantity"), re-price, bid cost and the contract budget by resource all read it without knowing it is a worksheet.
//
// Owner rules: markup is added only on the BOQ line; a tender estimate has margin 0; every figure is cost, excluding VAT.

export const WS_GROUPS = ["materials", "labour", "equipment", "subcontract"] as const;
export type WsGroup = (typeof WS_GROUPS)[number];
export const WS_GROUP_LABEL: Record<WsGroup, string> = { materials: "Materials", labour: "Labour", equipment: "Equipment", subcontract: "Subcontract" };

/**
 * estimate_lines.component has a fixed list (0131) with no "equipment" or "subcontract". Each group takes the category whose contract
 * budget resource type is the right one (estimates/rules.ts RESOURCE_FOR_COMPONENT): equipment -> moulds (21 Asset),
 * subcontract -> erection (41 Sub Contractor). The group itself is kept in the line's custom_data, which is what this screen reads.
 */
export const COMPONENT_FOR_GROUP: Record<WsGroup, "materials" | "labour" | "moulds" | "erection"> = {
  materials: "materials", labour: "labour", equipment: "moulds", subcontract: "erection",
};
const GROUP_FOR_COMPONENT: Record<string, WsGroup> = { materials: "materials", labour: "labour", moulds: "equipment", erection: "subcontract" };

export const DEFAULT_OVERHEAD_PCT = 10;
export const MAX_ROWS = 200;
export const MAX_QTY_PER_UNIT = 1_000_000;
export const MAX_RATE = 999_999_999;
/** numeric(14,3) and numeric(14,2): what one stored line may hold. */
const MAX_LINE_QTY = 99_999_999_999.999;
const MAX_LINE_COST = 999_999_999_999.99;
/** Every line of a worksheet is one part, so the whole estimate is one rate and never "several parts" (estimates/rules.ts priceableParts). */
export const WS_WBS = "1";
const OVERHEAD_CODE = "rw_overhead";

export const WORKSHEET_NAME_PREFIX = "Rate worksheet";
export const worksheetName = (item: { item_no: string | null; description: string }): string =>
  `${WORKSHEET_NAME_PREFIX} ${[item.item_no, item.description].filter(Boolean).join(" ")}`.replace(/\s+/g, " ").trim().slice(0, 120);
export const isWorksheetName = (name: string | null | undefined): boolean => typeof name === "string" && name.startsWith(WORKSHEET_NAME_PREFIX);

export type WsRow = {
  group: WsGroup;
  description: string;
  uom: string | null;
  /** How much of the resource ONE BOQ unit needs. */
  qty_per_unit: number;
  waste_pct: number;
  /** Cost of one unit of the resource, excluding VAT. */
  rate: number;
  product_id: string | null;
};

export type WsMeta = { v: 1; boq_line_id: string; overhead_pct: number; boq_qty: number };

/** What estimates.custom_data says about a worksheet; null for every other estimate. */
export function worksheetMeta(customData: unknown): WsMeta | null {
  const m = (customData as { rate_worksheet?: unknown } | null | undefined)?.rate_worksheet as Record<string, unknown> | null | undefined;
  if (!m || typeof m !== "object" || !isUuid(m.boq_line_id)) return null;
  const o = Number(m.overhead_pct);
  const q = Number(m.boq_qty);
  return { v: 1, boq_line_id: (m.boq_line_id as string).toLowerCase(), overhead_pct: Number.isFinite(o) && o >= 0 && o <= 100 ? o : 0, boq_qty: Number.isFinite(q) && q > 0 ? q : 0 };
}

// ── Reading what a person typed ──────────────────────────────────────────────────────────────────────────────────────────

/** A number from a request: a finite number, or a string that is one. Anything else (text, NaN, Infinity, an object) is null. */
function numberOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return null;
}
const roundTo = (n: number, dp: number): number => roundHalfAway(n, dp);

/** Overhead percent: 0 to 100, two places. Null when it is not a number in that range. */
export function cleanOverhead(v: unknown): number | null {
  const n = numberOf(v);
  return n === null || n < 0 || n > 100 ? null : roundTo(n, 2);
}

export type CleanRows = { ok: true; rows: WsRow[] } | { ok: false; error: string };

/**
 * The rows of a save request, checked. A row with no name and no figures is an empty row and is dropped; any other fault names its row
 * and refuses the whole save, so nothing is stored that the person did not type.
 */
export function cleanRows(raw: unknown): CleanRows {
  if (!Array.isArray(raw)) return { ok: false, error: "rows are required" };
  if (raw.length > MAX_ROWS) return { ok: false, error: `At most ${MAX_ROWS} resources on one worksheet` };
  const rows: WsRow[] = [];
  for (let i = 0; i < raw.length; i++) {
    const x = (raw[i] ?? {}) as Record<string, unknown>;
    const n = i + 1;
    const description = typeof x.description === "string" ? x.description.replace(/\s+/g, " ").trim() : "";
    const blank = (v: unknown) => v == null || v === "" || v === 0 || v === "0";
    if (!description && blank(x.qty_per_unit) && blank(x.rate) && blank(x.waste_pct)) continue;
    if (!description) return { ok: false, error: `Row ${n} needs a name` };
    if (description.length > 200) return { ok: false, error: `Row ${n}: the name is too long (200 characters at most)` };
    if (!(WS_GROUPS as readonly unknown[]).includes(x.group)) return { ok: false, error: `Row ${n}: choose Materials, Labour, Equipment or Subcontract` };
    const qty = numberOf(x.qty_per_unit ?? 0);
    const waste = numberOf(x.waste_pct ?? 0);
    const rate = numberOf(x.rate ?? 0);
    if (qty === null || qty < 0 || qty > MAX_QTY_PER_UNIT) return { ok: false, error: `Row ${n}: the quantity must be a number from 0 to ${MAX_QTY_PER_UNIT.toLocaleString("en-US")}` };
    if (waste === null || waste < 0 || waste > 100) return { ok: false, error: `Row ${n}: waste must be a number from 0 to 100` };
    if (rate === null || rate < 0 || rate > MAX_RATE) return { ok: false, error: `Row ${n}: the rate must be a number from 0 to ${MAX_RATE.toLocaleString("en-US")}` };
    const uom = typeof x.uom === "string" && x.uom.trim() ? x.uom.trim().slice(0, 20) : null;
    if (x.product_id != null && x.product_id !== "" && !isUuid(x.product_id)) return { ok: false, error: `Row ${n}: that resource is not in the library` };
    rows.push({
      group: x.group as WsGroup, description, uom, qty_per_unit: roundTo(qty, 6), waste_pct: roundTo(waste, 2), rate: roundTo(rate, 4),
      product_id: isUuid(x.product_id) ? x.product_id.toLowerCase() : null,
    });
  }
  return { ok: true, rows };
}

// ── The stored lines ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type WsStoredLine = {
  sort_order: number; code: string; group_key: string; description: string; uom: string | null; qty: number; waste_pct: number;
  unit_cost: number; cost_total: number; component: string; product_id: string | null; source: "manual"; wbs_code: string;
  custom_data: Record<string, unknown>;
};

export type WsBuild =
  | { ok: true; lines: WsStoredLine[]; rowCosts: number[]; byGroup: Record<WsGroup, number>; direct: number; overhead: number; total: number }
  | { ok: false; error: string };

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);

/**
 * The estimate lines a worksheet is stored as, for the BOQ quantity it prices. Each resource: quantity = per unit x BOQ quantity (three
 * places, the column's own), cost = the estimate's own line rule (quantity with waste, times the rate, to the cent). Overhead is one
 * line worked out on the direct cost, written the way every estimate writes it (category overhead, measured in "cost"). Whole cents
 * are added as integers, so direct + overhead is exactly the total.
 */
export function buildLines(rows: readonly WsRow[], overheadPct: number, boqQty: number): WsBuild {
  if (!(boqQty > 0) || !Number.isFinite(boqQty)) return { ok: false, error: "The line has no quantity to build a rate for" };
  const lines: WsStoredLine[] = [];
  const rowCosts: number[] = [];
  const groupCents: Record<WsGroup, number> = { materials: 0, labour: 0, equipment: 0, subcontract: 0 };
  let directCents = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const qty = roundQty(r.qty_per_unit * boqQty);
    const cost = lineCost(qty, r.waste_pct, r.rate) ?? 0;
    if (!Number.isFinite(qty) || !Number.isFinite(cost) || qty > MAX_LINE_QTY || cost > MAX_LINE_COST) return { ok: false, error: `Row ${i + 1}: that quantity or cost is too large` };
    rowCosts.push(cost);
    groupCents[r.group] += cents(cost);
    directCents += cents(cost);
    lines.push({
      sort_order: i + 1, code: `rw_${i + 1}`, group_key: r.group, description: r.description, uom: r.uom, qty, waste_pct: r.waste_pct,
      unit_cost: r.rate, cost_total: cost, component: COMPONENT_FOR_GROUP[r.group], product_id: r.product_id, source: "manual", wbs_code: WS_WBS,
      custom_data: { group: WS_GROUP_LABEL[r.group], rw: { group: r.group, qpu: r.qty_per_unit } },
    });
  }
  const direct = directCents / 100;
  const factor = round4(overheadPct / 100);
  const overhead = factor > 0 && direct > 0 ? lineCost(direct, 0, factor) ?? 0 : 0;
  if (overhead > 0) {
    lines.push({
      sort_order: rows.length + 1, code: OVERHEAD_CODE, group_key: "overhead", description: `Overhead ${overheadPct}%`, uom: "cost", qty: direct, waste_pct: 0,
      unit_cost: factor, cost_total: overhead, component: "overhead", product_id: null, source: "manual", wbs_code: WS_WBS,
      custom_data: { group: "Overhead", rw: { overhead: true } },
    });
  }
  const total = (directCents + cents(overhead)) / 100;
  if (total > MAX_LINE_COST) return { ok: false, error: "That cost is too large" };
  const byGroup = { materials: groupCents.materials / 100, labour: groupCents.labour / 100, equipment: groupCents.equipment / 100, subcontract: groupCents.subcontract / 100 };
  return { ok: true, lines, rowCosts, byGroup, direct, overhead, total };
}

// ── The price ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type WsPrice = { ok: true; cost_per_unit: number; rate: number; amount: number } | { ok: false; reason: string };

/**
 * What applying the worksheet gives the BOQ line. This is not a second calculation: it calls the very functions the apply path calls
 * (estimates/server.ts repriceBoqLines), in the same order: the whole estimate's cost spread over the BOQ quantity to four places,
 * the rate from that cost and the BOQ line's markup to two places, the amount from the quantity, the rate and the line's discount.
 */
export function priceFromTotal(total: number, boqQty: number, markupPct: number, discountPct = 0): WsPrice {
  const out: OutputCost = { key: "total", kind: "total", label: "Whole estimate", cost: round2(total), qty: null, unit: null, lines: 0, unpriced: 0 };
  const pu = costPerUnit({ basis: "total", out, boqQty, sharePct: 100 });
  if (!pu.ok) return { ok: false, reason: pu.reason };
  const cost = sumPerUnit([pu.perUnit]);
  const rate = rateFromCost(cost, markupPct);
  return { ok: true, cost_per_unit: cost, rate, amount: round2(boqQty * rate * (1 - (Number(discountPct) || 0) / 100)) };
}

export type WsSummary = {
  /** Cost of each row for the whole BOQ line, in the order given. */
  rowCosts: number[];
  byGroup: Record<WsGroup, number>;
  direct: number; overhead: number; total: number;
  cost_per_unit: number | null; rate: number | null; amount: number | null;
  /** Why there is no rate (no quantity, no cost yet, a figure too large). */
  problem: string | null;
};

/** Everything the summary shows, from the rows as typed. The same build and the same price rule as save and apply. */
export function summarise(args: { rows: readonly WsRow[]; overheadPct: number; boqQty: number; markupPct: number; discountPct?: number }): WsSummary {
  const empty: WsSummary = { rowCosts: args.rows.map(() => 0), byGroup: { materials: 0, labour: 0, equipment: 0, subcontract: 0 }, direct: 0, overhead: 0, total: 0, cost_per_unit: null, rate: null, amount: null, problem: null };
  const b = buildLines(args.rows, args.overheadPct, args.boqQty);
  if (!b.ok) return { ...empty, problem: b.error };
  const p = priceFromTotal(b.total, args.boqQty, args.markupPct, args.discountPct ?? 0);
  return {
    rowCosts: b.rowCosts, byGroup: b.byGroup, direct: b.direct, overhead: b.overhead, total: b.total,
    cost_per_unit: p.ok ? p.cost_per_unit : null, rate: p.ok ? p.rate : null, amount: p.ok ? p.amount : null, problem: p.ok ? null : p.reason,
  };
}

// ── Reading a stored worksheet back ──────────────────────────────────────────────────────────────────────────────────────

const isOverheadLine = (l: Pick<EstLine, "code" | "component" | "uom">): boolean => l.code === OVERHEAD_CODE || (l.component === "overhead" && (l.uom ?? "").trim().toLowerCase() === "cost");

/**
 * The rows of a stored worksheet, per one BOQ unit. The per-unit quantity is the one that was typed (kept on the line); a line added
 * elsewhere (the estimate screen) has none, so its quantity is divided by the quantity the worksheet was saved for.
 */
export function rowsFromLines(lines: readonly EstLine[], savedForQty: number): WsRow[] {
  const rows: WsRow[] = [];
  for (const l of lines) {
    if (isOverheadLine(l)) continue;
    const rw = (l.custom_data as { rw?: { group?: unknown; qpu?: unknown } } | null)?.rw;
    const group = (WS_GROUPS as readonly unknown[]).includes(rw?.group) ? (rw!.group as WsGroup) : GROUP_FOR_COMPONENT[l.component ?? ""] ?? "materials";
    const typed = typeof rw?.qpu === "number" && Number.isFinite(rw.qpu) && rw.qpu >= 0 ? rw.qpu : null;
    const qpu = typed ?? (savedForQty > 0 ? roundTo(Number(l.qty) / savedForQty, 6) : 0);
    rows.push({ group, description: l.description, uom: l.uom, qty_per_unit: qpu, waste_pct: Number(l.waste_pct) || 0, rate: l.unit_cost != null ? Number(l.unit_cost) : 0, product_id: l.product_id });
  }
  return rows;
}

/** The library group a product starts in, from its item type; the person may add it to any group. */
export function groupForItemType(itemType: string | null | undefined): WsGroup {
  if (itemType === "service") return "labour";
  if (itemType === "tool_equipment") return "equipment";
  return "materials";
}

// ── Words behind the "i" (two sentences, 160 characters; held by test) ───────────────────────────────────────────────────

export const WORKSHEET_TIPS = {
  qtyPerUnit: "How much of the resource one BOQ unit needs. For labour and equipment: hours per unit.",
  waste: "Extra quantity bought or used beyond the net need, as a percent.",
  rate: "Your cost for one unit of the resource, excluding VAT. A library resource starts from its cost in Products.",
  overhead: "A percent added on the direct cost of this line. It is part of the cost, before markup.",
  markup: "Markup is added once, on the BOQ line. Change it in the BOQ row, not here.",
  wholeLine: "Per unit times the BOQ quantity. This is what the bid cost and the project budget read.",
  apply: "Prices the BOQ line from this worksheet: cost per unit, then the line's markup gives the rate.",
  copy: "Replaces the rows here with the rows of another saved worksheet. Nothing is stored until you save.",
} as const;
