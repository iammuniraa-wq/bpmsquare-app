// PCBS hollow-core slab estimate (docs/design/pcbs-precast-estimator-2026-12-07.md). A template made of data: inputs, rates and rule
// lines the standard estimator already runs. The strand pattern and the span limit are lookups by slab thickness and load class,
// held as ordinary rates (tables.ts) and picked by `(hc_thk == 265) * hc_str_265 + ...`, so a workspace edits a table cell in
// Settings > Estimate templates > Rates like any other rate. INDICATIVE: an engineer confirms the pattern before a quote goes out.

import type { StarterTemplate } from "@/lib/estimator/starterTemplates";
import { BASIS_GROUP, CHECKS_GROUP } from "@/lib/estimator/basis";
import { groupSlug } from "@/lib/estimator/types";
import type { TemplateRate, TemplateRule } from "@/lib/estimator/types";
import { COMMON_RATES, FREE_RATE, MIX_RATES } from "./common";
import { HC_LOAD_CLASSES, HC_THICKNESS } from "./tables";

const G_MAT = "Concrete and strand";
const G_JOINT = "Topping and grout";
const G_PROD = "Production and handling";
const G_DEL = "Transport and erection";
const G_OVH = "Overhead";
const G_CNT = "Contingency";
const sub = (g: string) => `sub_${groupSlug(g)}`;

const byThickness = (prefix: string): string => HC_THICKNESS.map((t) => `(hc_thk == ${t.mm}) * ${prefix}_${t.mm}`).join(" + ");
const byLoad = (prefix: string): string => HC_LOAD_CLASSES.map((l) => `(hc_load == ${l.value}) * ${prefix}_f${l.value}`).join(" + ");

const TABLE_RATES: TemplateRate[] = [
  ...HC_THICKNESS.map((t) => ({ key: `hc_conc_${t.mm}`, label: `${t.mm} mm slab: concrete per m² (indicative, engineer to confirm)`, unit: "m³/m²", value: t.conc })),
  ...HC_THICKNESS.map((t) => ({ key: `hc_str_${t.mm}`, label: `${t.mm} mm slab: 12.7 mm strands per 1.2 m slab at load class 1 (indicative, engineer to confirm)`, unit: "strands", value: t.strands })),
  ...HC_THICKNESS.map((t) => ({ key: `hc_span_${t.mm}`, label: `${t.mm} mm slab: longest span at load class 1 (indicative, engineer to confirm)`, unit: "m", value: t.span })),
  ...HC_LOAD_CLASSES.map((l) => ({ key: `lc_str_f${l.value}`, label: `Load class ${l.value}: strand factor (indicative, engineer to confirm)`, unit: "x", value: l.strandFactor })),
  ...HC_LOAD_CLASSES.map((l) => ({ key: `lc_span_f${l.value}`, label: `Load class ${l.value}: span factor (indicative, engineer to confirm)`, unit: "x", value: l.spanFactor })),
];

const HC_RATES: TemplateRate[] = [
  // D365: every hollow-core order carries 0.218 route hours per m2 of slab, whatever the thickness (9,213 orders read 2026-12-21).
  { key: "hc_mh_per_m2", label: "Route hours per m² of slab (D365, Hole form)", unit: "h/m²", value: 0.218 },
  { key: "joint_grout_m3_m", label: "Joint grout per metre of joint (indicative)", unit: "m³/m", value: 0.005 },
  { key: "grout_cost_m3", label: "Joint grout price (placeholder)", unit: "per m³", value: 650 },
  { key: "topping_cost_m3", label: "Topping concrete price, delivered (placeholder)", unit: "per m³", value: 330, low: 290, high: 380 },
  { key: "hc_line_cost_m2", label: "Casting line, saw and power per m² of slab (placeholder)", unit: "per m²", value: 18, low: 15, high: 24 },
  { key: "cutout_h_each", label: "Cutting one opening: man-hours (placeholder)", unit: "h", value: 0.75 },
  { key: "yard_cost_m2_day", label: "Yard storage and curing per m² and day (placeholder)", unit: "per m²-day", value: 0.35 },
  { key: "truck_w_m", label: "Trailer usable width (indicative)", unit: "m", value: 2.4 },
  { key: "truck_max_layers", label: "Most slabs stacked on a trailer (indicative)", unit: "layers", value: 8 },
  { key: "truck_stack_m", label: "Stack height allowed on a trailer (indicative)", unit: "m", value: 2.7 },
  { key: "erect_mh_per_m2", label: "Erection man-hours per m² of slab (placeholder)", unit: "h/m²", value: 0.35, low: 0.28, high: 0.5 },
];

const free = { kind: "rate" as const, rate: FREE_RATE };
const rule = (r: TemplateRule): TemplateRule => r;
const rt = (rate: string) => ({ kind: "rate" as const, rate });

export const PCBS_HOLLOW_CORE_STARTER: StarterTemplate = {
  name: "Hollow-core slabs (PCBS, indicative)",
  description:
    "Hollow-core slab floors: slabs from the area or a count, the strand pattern from thickness and load class, concrete and strand, topping and grout, transport by weight and trailer, crane picks and erection. The strand and span tables are INDICATIVE and the prices are PLACEHOLDERS: an engineer confirms the pattern, and the rates are replaced with supplier or F&O prices. Copy the template to change them.",
  trade: "precast",
  icon: "building",
  keywords: ["hollow core", "hollow-core", "hcs", "slab", "slabs", "floor", "plank", "planks", "precast floor", "span", "topping"],
  quote_granularity: "group",
  // Drawn as real slabs: span, slab width and thickness (the two choices give metres and millimetres), how many, and the topping.
  visual: { form: "hollow_core", length: "hc_span_m", width: "hc_module", height: "hc_thk", count: "hc_slabs_n", area: "hc_area_m2", topping: "hc_topping_mm" },

  inputs: [
    { key: "hc_area_m2", label: "Floor area to cover", type: "number", default: 1200, min: 0, max: 200000, unit: "m²", section: "The slabs", scenario_values: [600, 2400, 4800] },
    { key: "hc_slabs_n", label: "Number of slabs (0 = from the area)", type: "number", default: 0, min: 0, max: 50000, unit: "nr", section: "The slabs" },
    { key: "hc_span_m", label: "Span", type: "number", default: 7.2, min: 1, max: 20, unit: "m", section: "The slabs", scenario_values: [6, 7.2, 8.4, 9.6] },
    { key: "hc_module", label: "Slab width", type: "select", default: "w12", unit: "m", section: "The slabs",
      options: [{ key: "w12", label: "1.2 m", value: 1.2 }, { key: "w06", label: "0.6 m", value: 0.6 }] },
    { key: "hc_thk", label: "Thickness", type: "select", default: "t265", unit: "mm", section: "The slabs",
      options: HC_THICKNESS.map((t) => ({ key: `t${t.mm}`, label: `${t.mm} mm`, value: t.mm })) },
    { key: "hc_load", label: "Load", type: "select", default: "lc2", section: "The slabs",
      options: HC_LOAD_CLASSES.map((l) => ({ key: l.key, label: l.label, value: l.value })) },
    { key: "hc_topping_mm", label: "Topping", type: "number", default: 50, min: 0, max: 150, unit: "mm", section: "On site", scenario_values: [0, 75] },
    { key: "hc_cutouts_n", label: "Openings to cut", type: "number", default: 4, min: 0, max: 5000, unit: "nr", section: "On site" },
    { key: "yard_days", label: "Days in the yard (curing and storage)", type: "number", default: 7, min: 0, max: 120, unit: "days", section: "Delivery", scenario_values: [3, 14, 21] },
    { key: "haul_km", label: "Distance to site", type: "number", default: 80, min: 0, max: 3000, unit: "km", section: "Delivery", scenario_values: [40, 150, 300, 600] },
  ],

  rates: [...MIX_RATES, ...COMMON_RATES, ...HC_RATES, ...TABLE_RATES],

  rules: [
    // ── Basis: what everything below is worked out from (no cost) ──
    rule({ code: "n_slabs", group: BASIS_GROUP, description: "Slabs", uom: "nr", component: "other", cost: free,
      qty: "if(hc_slabs_n > 0, hc_slabs_n, ceil(round(hc_area_m2 / (hc_span_m * hc_module), 4)))" }),
    rule({ code: "a_slabs", group: BASIS_GROUP, description: "Slab area", uom: "m2", component: "other", cost: free,
      qty: "qty_n_slabs * hc_span_m * hc_module" }),
    rule({ code: "v_conc", group: BASIS_GROUP, description: "Concrete in the slabs", uom: "m3", component: "other", cost: free,
      qty: `qty_a_slabs * (${byThickness("hc_conc")})` }),
    rule({ code: "w_total", group: BASIS_GROUP, description: "Weight of the slabs", uom: "t", component: "other", cost: free,
      qty: "qty_v_conc * concrete_density_t_m3" }),
    rule({ code: "strands", group: BASIS_GROUP, description: "12.7 mm strands in each slab (indicative)", uom: "strands", component: "other", cost: free,
      qty: `ceil(round((${byThickness("hc_str")}) * (${byLoad("lc_str")}) * hc_module / 1.2, 4))` }),
    rule({ code: "loads", group: BASIS_GROUP, description: "Trailer loads", uom: "load", component: "other", cost: free,
      qty: "ceil(qty_n_slabs / max(1, min(floor(truck_payload_t / max(0.001, qty_w_total / max(1, qty_n_slabs))), floor(truck_w_m / hc_module) * min(truck_max_layers, floor(truck_stack_m / (hc_thk / 1000))))))" }),

    // ── Concrete and strand ──
    rule({ code: "sand", group: G_MAT, description: "Sand", uom: "t", qty: "qty_v_conc * mix_sand_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("sand_cost_t") }),
    rule({ code: "agg38", group: G_MAT, description: "Aggregate 3/8 inch", uom: "t", qty: "qty_v_conc * mix_agg38_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("agg38_cost_t") }),
    rule({ code: "agg34", group: G_MAT, description: "Aggregate 3/4 inch", uom: "t", qty: "qty_v_conc * mix_agg34_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("agg34_cost_t") }),
    rule({ code: "cem", group: G_MAT, description: "Grey cement", uom: "t", qty: "qty_v_conc * mix_cement_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("cement_cost_t") }),
    rule({ code: "msi", group: G_MAT, description: "Micro silica", uom: "t", qty: "qty_v_conc * mix_msilica_t_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("msilica_cost_t") }),
    rule({ code: "hyp", group: G_MAT, description: "Hyper Plast ES915", uom: "L", qty: "qty_v_conc * mix_hyperplast_l_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("hyperplast_cost_l") }),
    rule({ code: "flo", group: G_MAT, description: "Flocrete AC100", uom: "L", qty: "qty_v_conc * mix_flocrete_l_m3", waste_pct: "concrete_waste_pct", component: "materials", cost: rt("flocrete_cost_l") }),
    rule({ code: "str", group: G_MAT, description: "Prestressing strand 12.7 mm", uom: "kg", qty: "qty_n_slabs * hc_span_m * qty_strands * strand_kg_m", waste_pct: 4, component: "materials", cost: rt("strand_cost_kg") }),

    // ── Topping and grout (on site) ──
    rule({ code: "top", group: G_JOINT, description: "Structural topping", uom: "m3", qty: "qty_a_slabs * hc_topping_mm / 1000", waste_pct: 3, component: "materials", cost: rt("topping_cost_m3") }),
    rule({ code: "mesh", group: G_JOINT, description: "Topping mesh", uom: "sheet", qty: "if(hc_topping_mm > 0, qty_a_slabs / wwf_sheet_m2, 0)", waste_pct: 5, component: "materials", cost: rt("wwf_cost_sheet") }),
    rule({ code: "grt", group: G_JOINT, description: "Joint grout", uom: "m3", qty: "qty_n_slabs * hc_span_m * joint_grout_m3_m", waste_pct: 5, component: "materials", cost: rt("grout_cost_m3") }),

    // ── Production and handling ──
    rule({ code: "lab", group: G_PROD, description: "Production labour (route hours)", uom: "h", qty: "qty_a_slabs * hc_mh_per_m2", component: "labour", cost: rt("labour_rate_hr") }),
    rule({ code: "bed", group: G_PROD, description: "Casting line, saw and power", uom: "m2", qty: "qty_a_slabs", component: "moulds", cost: rt("hc_line_cost_m2") }),
    rule({ code: "cut", group: G_PROD, description: "Cutting openings", uom: "h", qty: "hc_cutouts_n * cutout_h_each", component: "labour", cost: rt("labour_rate_hr") }),
    rule({ code: "yrd", group: G_PROD, description: "Yard storage and curing", uom: "m2-day", qty: "qty_a_slabs * yard_days", component: "other", cost: rt("yard_cost_m2_day") }),

    // ── Transport and erection ──
    rule({ code: "hlg", group: G_DEL, description: "Transport to site", uom: "load-km", qty: "qty_loads * haul_km", component: "transport", cost: rt("transport_cost_load_km") }),
    rule({ code: "hdl", group: G_DEL, description: "Loading and unloading", uom: "load", qty: "qty_loads", component: "transport", cost: rt("handling_cost_load") }),
    rule({ code: "crn", group: G_DEL, description: "Crane (one pick per slab)", uom: "day", qty: "ceil(qty_n_slabs / crane_picks_per_day)", component: "erection", cost: rt("crane_cost_day") }),
    rule({ code: "erc", group: G_DEL, description: "Erection crew", uom: "h", qty: "qty_a_slabs * erect_mh_per_m2", component: "erection", cost: rt("erect_crew_rate_hr") }),

    // ── Overhead, then contingency on everything before it ──
    // D365 charges overhead per route hour, not as a share of the cost.
    rule({ code: "ind", group: G_OVH, description: "Indirect labour", uom: "h", qty: "qty_lab", component: "overhead", cost: rt("indirect_rate_hr") }),
    rule({ code: "ovh", group: G_OVH, description: "Plant overhead", uom: "h", qty: "qty_lab", component: "overhead", cost: rt("plant_overhead_rate_hr") }),
    rule({ code: "cnt", group: G_CNT, description: "Contingency", uom: "cost", qty: `${sub(G_MAT)} + ${sub(G_JOINT)} + ${sub(G_PROD)} + ${sub(G_DEL)} + ${sub(G_OVH)}`, component: "other", cost: rt("contingency_factor") }),

    // ── Checks: a line here means something needs an engineer's look ──
    rule({ code: "chk_span", group: CHECKS_GROUP, description: "The span is longer than the indicative table allows for this thickness and load. Choose a thicker slab or ask engineering.", uom: "check", component: "other", cost: free,
      qty: `hc_span_m > (${byThickness("hc_span")}) * (${byLoad("lc_span")})` }),
    rule({ code: "chk_truck", group: CHECKS_GROUP, description: "The slab is longer than a standard trailer: special transport is not in the price.", uom: "check", component: "other", cost: free,
      qty: "hc_span_m > truck_len_m" }),
  ],
};
