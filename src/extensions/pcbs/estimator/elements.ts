// PCBS precast elements estimate: wall panels, columns, beams, stairs and double tees. Dimensions give a volume per family; the
// concrete is worked out from PCBS's own consumption per m3 (BCC), reinforcement from kg per m3 per family (editable), accessories
// from per-m3 factors. Route hours are D365's: 20 h per m3, and for boundary wall pieces 27 (columns) and 31 (beams and footings), as on
// PCBS's completed 2026 production orders. Labour and overhead are those hours at D365's rates per hour (common.ts), material prices
// follow the D365 items. Moulds are amortised over their repetitions, and the yard time grows with them, which is the trade-off the
// Scenarios tab shows. Moulds, yard, transport and erection prices are still PLACEHOLDERS (see tables.ts).

import type { StarterTemplate } from "@/lib/estimator/starterTemplates";
import { BASIS_GROUP, CHECKS_GROUP } from "@/lib/estimator/basis";
import { groupSlug } from "@/lib/estimator/types";
import type { TemplateInput, TemplateRate, TemplateRule } from "@/lib/estimator/types";
import { COMMON_RATES, D365_ITEM, FREE_RATE, MIX_RATES } from "./common";

const G_MAT = "Concrete materials";
const G_REB = "Reinforcement and accessories";
const G_PROD = "Moulds, labour and yard";
const G_DEL = "Transport and erection";
const G_OVH = "Overhead";
const G_CNT = "Contingency";
const sub = (g: string) => `sub_${groupSlug(g)}`;

type Family = { key: "wall" | "col" | "beam" | "stair" | "tee"; label: string; n: number; l: number; w: number; t: number; rebar: number; lenLabel: string; wLabel: string; tLabel: string };

// Dimensions are the element's own length, width and thickness in metres; a stair's thickness is the waist plus half a step and a
// double tee's is the flange plus the stems spread over the width, so volume = n x l x w x t holds for all five.
export const ELEMENT_FAMILIES: Family[] = [
  { key: "wall", label: "Wall panels", n: 20, l: 6, w: 3, t: 0.2, rebar: 90, lenLabel: "Length", wLabel: "Height", tLabel: "Thickness" },
  { key: "col", label: "Columns", n: 12, l: 4, w: 0.4, t: 0.4, rebar: 180, lenLabel: "Height", wLabel: "Width", tLabel: "Depth" },
  { key: "beam", label: "Beams", n: 16, l: 6, w: 0.3, t: 0.5, rebar: 160, lenLabel: "Length", wLabel: "Width", tLabel: "Depth" },
  { key: "stair", label: "Stairs", n: 0, l: 3, w: 1.2, t: 0.28, rebar: 140, lenLabel: "Flight length", wLabel: "Width", tLabel: "Waist plus half a step" },
  { key: "tee", label: "Double tees", n: 0, l: 12, w: 2.4, t: 0.15, rebar: 120, lenLabel: "Span", wLabel: "Width", tLabel: "Equivalent solid thickness" },
];

const famInputs = (f: Family): TemplateInput[] => [
  { key: `${f.key}_n`, label: "Number", type: "number", default: f.n, min: 0, max: 20000, unit: "nr", section: f.label },
  { key: `${f.key}_l`, label: f.lenLabel, type: "number", default: f.l, min: 0.3, max: 30, unit: "m", section: f.label },
  { key: `${f.key}_w`, label: f.wLabel, type: "number", default: f.w, min: 0.1, max: 6, unit: "m", section: f.label },
  { key: `${f.key}_t`, label: f.tLabel, type: "number", default: f.t, min: 0.03, max: 3, unit: "m", section: f.label },
];

const vol = (f: Family): string => `${f.key}_n * ${f.key}_l * ${f.key}_w * ${f.key}_t`;
const SUM = (fn: (f: Family) => string): string => ELEMENT_FAMILIES.map(fn).join(" + ");

const ELEMENT_RATES: TemplateRate[] = [
  { key: "mh_per_m3", label: "Route hours per m³ (D365, PC Form)", unit: "h/m³", value: 20 },
  { key: "mh_bw_col_m3", label: "Route hours per m³, boundary wall columns (D365)", unit: "h/m³", value: 27 },
  { key: "mh_bw_beam_m3", label: "Route hours per m³, boundary wall beams and footings (D365)", unit: "h/m³", value: 31 },
  ...ELEMENT_FAMILIES.map((f) => ({ key: `rebar_kg_m3_${f.key}`, label: `Reinforcement in ${f.label.toLowerCase()} (placeholder, typed per element in BCC)`, unit: "kg/m³", value: f.rebar })),
  { key: "spacers_per_m3", label: "Spacers per m³ (BCC: face area x 5.25 x 1.05)", unit: "nr/m³", value: 22 },
  { key: "chamfer_per_m3", label: "Plastic chamfer per m³ (BCC)", unit: "nr/m³", value: 6 },
  { key: "tie_wire_roll_per_kg", label: "Tie wire rolls per kg of reinforcement (BCC: kg x 20 / 7 / 1000)", unit: "roll/kg", value: 0.00286 },
  { key: "anchors_per_element", label: "Lifting anchors per element (BCC)", unit: "nr", value: 2 },
  { key: "eps_board_m2", label: "Polystyrene board size (BCC: area / 0.75)", unit: "m²/board", value: 0.75 },
  { key: "spacer_cost", label: "Chair spacer price (D365)", unit: "per pcs", value: 0.09, product_sku: D365_ITEM.spacer },
  { key: "chamfer_cost", label: "Plastic chamfer price (D365)", unit: "per pcs", value: 1, product_sku: D365_ITEM.chamfer },
  { key: "tie_wire_cost_roll", label: "Tie wire roll price (D365)", unit: "per roll", value: 30, product_sku: D365_ITEM.tie_wire },
  { key: "anchor_cost", label: "Lifting anchor 2.5 t price (D365)", unit: "per pcs", value: 1.4, product_sku: D365_ITEM.anchor },
  { key: "eps_cost_board", label: "Polystyrene sheet 50 mm price (D365)", unit: "per sheet", value: 13, product_sku: D365_ITEM.eps },
  { key: "mould_cost_m3", label: "Steel mould price per m³ of element (placeholder)", unit: "per m³", value: 2400, low: 1900, high: 3000 },
  { key: "mould_reuse_pct", label: "Share of a mould's cost recovered on later jobs (placeholder)", unit: "%", value: 40 },
  { key: "factory_day_cost", label: "Casting line and yard time per day (placeholder)", unit: "per day", value: 650, low: 500, high: 850 },
  { key: "erect_mh_per_m3", label: "Erection man-hours per m³ (placeholder)", unit: "h/m³", value: 3, low: 2.4, high: 4 },
];

const free = { kind: "rate" as const, rate: FREE_RATE };
const rule = (r: TemplateRule): TemplateRule => r;
const rt = (rate: string) => ({ kind: "rate" as const, rate });

export const PCBS_ELEMENTS_STARTER: StarterTemplate = {
  name: "Precast elements (PCBS, BCC method)",
  description:
    "Wall panels, columns, beams, stairs and double tees: dimensions give the volume, the concrete follows PCBS's own consumption per m³ (BCC sheet), reinforcement is kg per m³ per family, moulds are amortised over their repetitions, and transport, crane and erection are separate lines. Prices are PLACEHOLDERS to be replaced with supplier or F&O prices; reinforcement per m³ is a guess until the bar schedule is known. Copy the template to change them.",
  trade: "precast",
  icon: "building",
  keywords: ["precast", "wall panel", "wall panels", "column", "columns", "beam", "beams", "stair", "stairs", "double tee", "double-tee", "tee", "mould", "elements", "BCC"],
  quote_granularity: "group",

  inputs: [
    ...ELEMENT_FAMILIES.flatMap(famInputs),
    { key: "bw_use", label: "Elements for", type: "select", default: "building", section: "Concrete",
      options: [{ key: "building", label: "A building", value: 1 }, { key: "boundary", label: "A boundary wall", value: 2 }] },
    { key: "white_pct", label: "White-cement face (share of the concrete)", type: "number", default: 0, min: 0, max: 100, unit: "%", section: "Concrete", scenario_values: [10, 25, 50] },
    { key: "eps_pct", label: "Insulated share of the wall panel area", type: "number", default: 0, min: 0, max: 100, unit: "%", section: "Concrete", scenario_values: [50, 100] },
    { key: "mould_reps", label: "Casts from each mould (repetitions)", type: "number", default: 12, min: 1, max: 300, unit: "nr", section: "Production", scenario_values: [4, 8, 24, 48] },
    { key: "yard_days", label: "Days in the yard (curing and storage)", type: "number", default: 7, min: 0, max: 120, unit: "days", section: "Production", scenario_values: [3, 14, 21] },
    { key: "haul_km", label: "Distance to site", type: "number", default: 80, min: 0, max: 3000, unit: "km", section: "Delivery", scenario_values: [40, 150, 300, 600] },
  ],

  rates: [...MIX_RATES, ...COMMON_RATES, ...ELEMENT_RATES],

  rules: [
    // ── Basis ──
    rule({ code: "v_total", group: BASIS_GROUP, description: "Concrete in all the elements", uom: "m3", component: "other", cost: free, qty: SUM(vol) }),
    rule({ code: "n_el", group: BASIS_GROUP, description: "Elements", uom: "nr", component: "other", cost: free, qty: SUM((f) => `${f.key}_n`) }),
    rule({ code: "a_total", group: BASIS_GROUP, description: "Face area (length x width) of all the elements", uom: "m2", component: "other", cost: free, qty: SUM((f) => `${f.key}_n * ${f.key}_l * ${f.key}_w`) }),
    ...ELEMENT_FAMILIES.map((f) => rule({ code: `vol_${f.key}`, group: BASIS_GROUP, description: `Concrete in the ${f.label.toLowerCase()}`, uom: "m3", component: "other", cost: free, qty: vol(f) })),
    rule({ code: "w_total", group: BASIS_GROUP, description: "Weight of the elements", uom: "t", component: "other", cost: free, qty: "qty_v_total * concrete_density_t_m3" }),
    rule({ code: "loads", group: BASIS_GROUP, description: "Trailer loads", uom: "load", component: "other", cost: free, qty: "ceil(qty_w_total / truck_payload_t)" }),
    rule({ code: "days", group: BASIS_GROUP, description: "Casting and yard days", uom: "day", component: "other", cost: free,
      qty: `if(qty_n_el > 0, min(mould_reps, max(${ELEMENT_FAMILIES.map((f) => `${f.key}_n`).join(", ")})) + yard_days, 0)` }),

    // ── Concrete materials (BCC consumption per m3) ──
    rule({ code: "sand", group: G_MAT, description: "Sand", uom: "t", qty: "qty_v_total * mix_sand_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("sand_cost_t") }),
    rule({ code: "agg38", group: G_MAT, description: "Aggregate 3/8 inch", uom: "t", qty: "qty_v_total * mix_agg38_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("agg38_cost_t") }),
    rule({ code: "agg34", group: G_MAT, description: "Aggregate 3/4 inch", uom: "t", qty: "qty_v_total * mix_agg34_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("agg34_cost_t") }),
    rule({ code: "cem", group: G_MAT, description: "Grey cement", uom: "t", qty: "qty_v_total * (1 - white_pct / 100) * mix_cement_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("cement_cost_t") }),
    rule({ code: "wcem", group: G_MAT, description: "White cement", uom: "t", qty: "qty_v_total * white_pct / 100 * mix_white_cement_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("white_cement_cost_t") }),
    rule({ code: "msi", group: G_MAT, description: "Micro silica", uom: "t", qty: "qty_v_total * mix_msilica_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("msilica_cost_t") }),
    rule({ code: "hyp", group: G_MAT, description: "Hyper Plast ES915", uom: "L", qty: "qty_v_total * mix_hyperplast_l_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("hyperplast_cost_l") }),
    rule({ code: "flo", group: G_MAT, description: "Flocrete AC100", uom: "L", qty: "qty_v_total * mix_flocrete_l_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("flocrete_cost_l") }),

    // ── Reinforcement and accessories ──
    rule({ code: "rbr", group: G_REB, description: "Reinforcement steel (cut and bent)", uom: "kg", qty: SUM((f) => `qty_vol_${f.key} * rebar_kg_m3_${f.key}`), waste_pct: 5, component: "materials", cost: rt("rebar_cost_kg") }),
    rule({ code: "tie", group: G_REB, description: "Tie wire", uom: "roll", qty: "qty_rbr * tie_wire_roll_per_kg", component: "materials", cost: rt("tie_wire_cost_roll") }),
    rule({ code: "spc", group: G_REB, description: "Spacers", uom: "nr", qty: "ceil(qty_v_total * spacers_per_m3 * 1.05)", component: "materials", cost: rt("spacer_cost") }),
    rule({ code: "chf", group: G_REB, description: "Plastic chamfer", uom: "nr", qty: "ceil(qty_v_total * chamfer_per_m3)", component: "materials", cost: rt("chamfer_cost") }),
    rule({ code: "anc", group: G_REB, description: "Lifting anchors", uom: "nr", qty: "qty_n_el * anchors_per_element", component: "materials", cost: rt("anchor_cost") }),
    rule({ code: "wwf", group: G_REB, description: "Welded wire mesh in wall panels", uom: "sheet", qty: "wall_n * wall_l * wall_w / wwf_sheet_m2", waste_pct: 5, component: "materials", cost: rt("wwf_cost_sheet") }),
    rule({ code: "eps", group: G_REB, description: "Polystyrene boards in wall panels", uom: "board", qty: "wall_n * wall_l * wall_w * eps_pct / 100 / eps_board_m2", waste_pct: 5, component: "materials", cost: rt("eps_cost_board") }),

    // ── Moulds, labour and yard ──
    rule({ code: "mld", group: G_PROD, description: "Moulds (a mould serves its repetitions, then the rest is recovered on later jobs)", uom: "m3",
      qty: `(${SUM((f) => `ceil(${f.key}_n / mould_reps) * ${f.key}_l * ${f.key}_w * ${f.key}_t`)}) * (1 - mould_reuse_pct / 100)`, component: "moulds", cost: rt("mould_cost_m3") }),
    // Route hours: 20 per m3, except boundary wall columns (27) and beams and footings (31).
    rule({ code: "lab", group: G_PROD, description: "Production labour (route hours)", uom: "h",
      qty: "qty_v_total * mh_per_m3 + (bw_use == 2) * (qty_vol_col * (mh_bw_col_m3 - mh_per_m3) + qty_vol_beam * (mh_bw_beam_m3 - mh_per_m3))", component: "labour", cost: rt("labour_rate_hr") }),
    rule({ code: "fac", group: G_PROD, description: "Casting line and yard time", uom: "day", qty: "qty_days", component: "other", cost: rt("factory_day_cost") }),

    // ── Transport and erection ──
    rule({ code: "hlg", group: G_DEL, description: "Transport to site", uom: "load-km", qty: "qty_loads * haul_km", component: "transport", cost: rt("transport_cost_load_km") }),
    rule({ code: "hdl", group: G_DEL, description: "Loading and unloading", uom: "load", qty: "qty_loads", component: "transport", cost: rt("handling_cost_load") }),
    rule({ code: "crn", group: G_DEL, description: "Crane (one pick per element)", uom: "day", qty: "ceil(qty_n_el / crane_picks_per_day)", component: "erection", cost: rt("crane_cost_day") }),
    rule({ code: "erc", group: G_DEL, description: "Erection crew", uom: "h", qty: "qty_v_total * erect_mh_per_m3", component: "erection", cost: rt("erect_crew_rate_hr") }),

    // ── Overhead, then contingency on everything before it ──
    // D365 charges overhead per route hour, not as a share of the cost.
    rule({ code: "ind", group: G_OVH, description: "Indirect labour", uom: "h", qty: "qty_lab", component: "overhead", cost: rt("indirect_rate_hr") }),
    rule({ code: "ovh", group: G_OVH, description: "Plant overhead", uom: "h", qty: "qty_lab", component: "overhead", cost: rt("plant_overhead_rate_hr") }),
    rule({ code: "cnt", group: G_CNT, description: "Contingency", uom: "cost", qty: `${sub(G_MAT)} + ${sub(G_REB)} + ${sub(G_PROD)} + ${sub(G_DEL)} + ${sub(G_OVH)}`, component: "other", cost: rt("contingency_factor") }),

    // ── Checks ──
    rule({ code: "chk_truck", group: CHECKS_GROUP, description: "An element is longer than a standard trailer: special transport is not in the price.", uom: "check", component: "other", cost: free,
      qty: `max(${ELEMENT_FAMILIES.map((f) => `(${f.key}_n > 0) * ${f.key}_l`).join(", ")}) > truck_len_m` }),
  ],
};
