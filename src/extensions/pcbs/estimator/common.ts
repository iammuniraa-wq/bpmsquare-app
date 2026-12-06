// Rates shared by both PCBS precast templates. The label says where the number comes from (see tables.ts): "BCC" is PCBS's own
// sheet, "indicative" is an engineering table to be confirmed, "placeholder" is a price nobody has supplied yet. That label is what
// a line shows as its price source.

import type { TemplateRate } from "@/lib/estimator/types";
import { MIX, STRAND_KG_M } from "./tables";

export const FREE_RATE = "free";

const r = (key: string, label: string, unit: string, value: number, range?: [number, number]): TemplateRate =>
  ({ key, label, unit, value, ...(range ? { low: range[0], high: range[1] } : {}) });

/** Concrete mix per m3 (BCC) and the prices of what goes into it (placeholder). */
export const MIX_RATES: TemplateRate[] = [
  r("mix_sand_t_m3", "Sand per m³ of concrete (BCC)", "t/m³", MIX.sand_t_m3),
  r("mix_agg_t_m3", "Aggregate per m³, 3/8 and 3/4 inch (BCC)", "t/m³", MIX.agg_t_m3),
  r("mix_cement_t_m3", "Grey cement per m³ (BCC)", "t/m³", MIX.cement_t_m3),
  r("mix_white_cement_t_m3", "White cement per m³ of white face concrete (BCC)", "t/m³", MIX.white_cement_t_m3),
  r("mix_msilica_t_m3", "Micro silica per m³ (BCC, 25 kg)", "t/m³", MIX.msilica_t_m3),
  r("mix_hyperplast_l_m3", "Hyper Plast ES915 per m³ (BCC)", "L/m³", MIX.hyperplast_l_m3),
  r("mix_flocrete_l_m3", "Flocrete AC100 per m³ (BCC)", "L/m³", MIX.flocrete_l_m3),
  r("concrete_waste_pct", "Wastage on concrete materials (placeholder)", "%", 2),
  r("concrete_density_t_m3", "Concrete density (indicative)", "t/m³", 2.5),

  r("sand_cost_t", "Sand price (placeholder)", "per t", 45),
  r("agg_cost_t", "Aggregate price (placeholder)", "per t", 55),
  r("cement_cost_t", "Grey cement price (placeholder)", "per t", 280, [240, 330]),
  r("white_cement_cost_t", "White cement price (placeholder)", "per t", 900, [800, 1100]),
  r("msilica_cost_t", "Micro silica price (placeholder)", "per t", 1200, [1000, 1500]),
  r("hyperplast_cost_l", "Hyper Plast ES915 price (placeholder)", "per L", 9),
  r("flocrete_cost_l", "Flocrete AC100 price (placeholder)", "per L", 12),
];

/** Steel, accessories, labour and delivery (placeholder prices; productivity from BCC where the sheet has it). */
export const COMMON_RATES: TemplateRate[] = [
  r(FREE_RATE, "No cost (a quantity or a check, not something bought)", "", 0),
  r("strand_kg_m", "12.7 mm strand weight (BCC)", "kg/m", STRAND_KG_M),
  r("strand_cost_kg", "Prestressing strand price (placeholder)", "per kg", 5.6, [5.0, 6.4]),
  r("rebar_cost_kg", "Reinforcement steel price, cut and bent (placeholder)", "per kg", 2.7, [2.4, 3.1]),
  r("wwf_sheet_m2", "Welded wire mesh sheet, 2.5 x 5.6 m (BCC)", "m²/sheet", 14),
  r("wwf_cost_sheet", "Welded wire mesh sheet price (placeholder)", "per sheet", 85),
  r("mh_per_m3", "Casting man-hours per m³ (BCC, 20 h)", "h/m³", 20),
  r("labour_rate_hr", "Production labour rate (placeholder)", "per h", 16, [14, 20]),
  r("truck_payload_t", "Trailer payload (indicative)", "t/load", 25),
  r("truck_len_m", "Trailer deck length (indicative)", "m", 13.6),
  r("transport_cost_load_km", "Transport per load and km (placeholder)", "per load-km", 4.5, [4, 6]),
  r("handling_cost_load", "Loading and unloading per load (placeholder)", "per load", 120),
  r("crane_picks_per_day", "Crane lifts per day (indicative)", "picks/day", 30),
  r("crane_cost_day", "Mobile crane with operator (placeholder)", "per day", 2600, [2300, 3200]),
  r("erect_crew_rate_hr", "Erection crew rate (placeholder)", "per man-hour", 20, [17, 25]),
  r("overhead_factor", "Factory and yard overhead, share of production cost (placeholder)", "fraction", 0.12, [0.1, 0.15]),
  r("contingency_factor", "Contingency, share of the cost (placeholder)", "fraction", 0.03, [0.02, 0.05]),
];

export const rateNote = (): string => "Placeholder rates are editable: copy the template and replace them with supplier or F&O prices.";
