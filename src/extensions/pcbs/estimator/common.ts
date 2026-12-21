// Rates shared by both PCBS precast templates. The label says where the number comes from (see tables.ts): "BCC" is PCBS's own
// sheet, "D365" is read from PCBS's Dynamics 365, "indicative" is an engineering table to be confirmed, "placeholder" is a price nobody
// has supplied yet. That label is what a line shows as its price source.
//
// Material prices name their D365 item (product_sku): when the item is synced, its cost (the average cost of its latest issues from
// stock, the same cost D365 puts on a production order) replaces the value here. The values here are that cost as read on UAT on
// 2026-12-21, so an estimate is right even before the sync has run. Labour and overhead are the rates D365 charges per route hour:
// cost category price 18.14 (PC Forming and Hole forming) and the costing sheet's 7.45 indirect labour and 14.90 plant overhead,
// all valid since 2022-02-01 (docs/design/pcbs-costing-and-planning-plan.md).

import type { TemplateRate } from "@/lib/estimator/types";
import { MIX, STRAND_KG_M } from "./tables";

export const FREE_RATE = "free";

const r = (key: string, label: string, unit: string, value: number, range?: [number, number], sku?: string): TemplateRate =>
  ({ key, label, unit, value, ...(range ? { low: range[0], high: range[1] } : {}), ...(sku ? { product_sku: sku } : {}) });

/** The D365 item numbers the prices are read from. Where BCC names two candidates, the one PCBS buys most. */
export const D365_ITEM = {
  sand: "0101020001", agg38: "0101010003", agg34: "0101010002", cement: "0101030003", white_cement: "0101030002", msilica: "0101040017",
  hyperplast: "0101040021", flocrete: "0101040022", strand: "0104000001", rebar: "0104000006", wwf: "0104000016", tie_wire: "0104000022",
  spacer: "0105000010", chamfer: "0204000004", anchor: "0105000026", eps: "0102000006",
} as const;

/** Rates D365 charges per hour of a production route (PC Form and Hole form alike). */
export const D365_HOURLY = { labour: 18.14, indirect: 7.45, plant_overhead: 14.9 } as const;

/** Concrete mix per m3 (BCC) and the prices of what goes into it (D365 average cost). */
export const MIX_RATES: TemplateRate[] = [
  r("mix_sand_t_m3", "Sand per m³ of concrete (BCC)", "t/m³", MIX.sand_t_m3),
  r("mix_agg38_t_m3", "Aggregate 3/8 inch per m³ (BCC)", "t/m³", MIX.agg38_t_m3),
  r("mix_agg34_t_m3", "Aggregate 3/4 inch per m³ (BCC)", "t/m³", MIX.agg34_t_m3),
  r("mix_cement_t_m3", "Grey cement per m³ (BCC)", "t/m³", MIX.cement_t_m3),
  r("mix_white_cement_t_m3", "White cement per m³ of white face concrete (BCC)", "t/m³", MIX.white_cement_t_m3),
  r("mix_msilica_t_m3", "Micro silica per m³ (BCC, 25 kg)", "t/m³", MIX.msilica_t_m3),
  r("mix_hyperplast_l_m3", "Hyper Plast ES915 per m³ (BCC)", "L/m³", MIX.hyperplast_l_m3),
  r("mix_flocrete_l_m3", "Flocrete AC100 per m³ (BCC)", "L/m³", MIX.flocrete_l_m3),
  r("concrete_waste_pct", "Wastage on concrete materials (placeholder)", "%", 2),
  r("concrete_density_t_m3", "Concrete density (indicative)", "t/m³", 2.5),

  r("sand_cost_t", "Sand price (D365)", "per t", 13.71, undefined, D365_ITEM.sand),
  r("agg38_cost_t", "Aggregate 3/8 inch price (D365)", "per t", 40, undefined, D365_ITEM.agg38),
  r("agg34_cost_t", "Aggregate 3/4 inch price (D365)", "per t", 35.46, undefined, D365_ITEM.agg34),
  r("cement_cost_t", "Grey cement price (D365)", "per t", 196.43, [190, 275], D365_ITEM.cement),
  r("white_cement_cost_t", "White cement price (D365)", "per t", 455, [420, 520], D365_ITEM.white_cement),
  r("msilica_cost_t", "Micro silica price (placeholder until D365 has a cost)", "per t", 1200, [1000, 1500], D365_ITEM.msilica),
  r("hyperplast_cost_l", "Hyper Plast ES915 price (D365)", "per L", 2.55, undefined, D365_ITEM.hyperplast),
  r("flocrete_cost_l", "Flocrete AC100 price (D365)", "per L", 1.29, undefined, D365_ITEM.flocrete),
];

/** Steel, labour and overhead from D365; delivery still placeholder. */
export const COMMON_RATES: TemplateRate[] = [
  r(FREE_RATE, "No cost (a quantity or a check, not something bought)", "", 0),
  r("strand_kg_m", "12.7 mm strand weight (BCC)", "kg/m", STRAND_KG_M),
  r("strand_cost_kg", "Prestressing strand price (D365)", "per kg", 4.212, [3.1, 4.55], D365_ITEM.strand),
  r("rebar_cost_kg", "Reinforcement steel price, 16 mm item (D365)", "per kg", 2.717, [2.2, 3.13], D365_ITEM.rebar),
  r("wwf_sheet_m2", "Welded wire mesh sheet, 2.5 x 5.6 m (BCC)", "m²/sheet", 14),
  r("wwf_cost_sheet", "Welded wire mesh sheet price, 6 mm (D365)", "per sheet", 86, undefined, D365_ITEM.wwf),
  r("labour_rate_hr", "Production labour per route hour (D365)", "per h", D365_HOURLY.labour, [16, 22]),
  r("indirect_rate_hr", "Indirect labour per route hour (D365 costing sheet)", "per h", D365_HOURLY.indirect),
  r("plant_overhead_rate_hr", "Plant overhead per route hour (D365 costing sheet)", "per h", D365_HOURLY.plant_overhead, [12, 20]),
  r("truck_payload_t", "Trailer payload (indicative)", "t/load", 25),
  r("truck_len_m", "Trailer deck length (indicative)", "m", 13.6),
  r("transport_cost_load_km", "Transport per load and km (placeholder)", "per load-km", 4.5, [4, 6]),
  r("handling_cost_load", "Loading and unloading per load (placeholder)", "per load", 120),
  r("crane_picks_per_day", "Crane lifts per day (indicative)", "picks/day", 30),
  r("crane_cost_day", "Mobile crane with operator (placeholder)", "per day", 2600, [2300, 3200]),
  r("erect_crew_rate_hr", "Erection crew rate (placeholder)", "per man-hour", 20, [17, 25]),
  r("contingency_factor", "Contingency, share of the cost (placeholder)", "fraction", 0.03, [0.02, 0.05]),
];

export const rateNote = (): string => "Prices marked D365 follow the synced item's cost. Placeholder rates are editable: copy the template and replace them.";
