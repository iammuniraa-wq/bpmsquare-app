// PCBS precast estimating tables and constants. All of this is DATA for the two PCBS estimate templates (hollowCore.ts, elements.ts):
// a workspace copies a template and edits these numbers as ordinary rates, so nothing here is code a deploy has to change.
//
// SOURCE AND STATUS OF EVERY NUMBER (read before quoting from them):
//   BCC     = PCBS's own bill of materials, Downloads/BCC.xlsx sheet C20M-MO-PRECAST (consumption per m3, 20 man-hours per m3,
//             WWF sheet 14 m2, spacer and EPS rules). These are the client's rules; the owner can confirm them with PCBS.
//   TABLE   = INDICATIVE engineering lookup written for this first draft (hollow-core strands, spans, self weight, load classes).
//             It is a plausible shape of a manufacturer's tables, NOT PCBS's or any producer's design data. An engineer must
//             confirm every pattern before a quote leaves the building.
//   PLACE   = PLACEHOLDER price or productivity. F&O UAT has almost no prices yet, so these are editable guesses in SAR, shown
//             as "placeholder" on the line's price source until a supplier price (an RFQ award) or an F&O cost replaces them.

/** The slab thicknesses offered, in mm, and their indicative data. TABLE. */
export const HC_THICKNESS = [
  // conc: net concrete in m3 per m2 of slab (cores deducted); strands: 12.7 mm strands in a 1.2 m wide slab at load class 1;
  // span: longest span in m at load class 1.
  { mm: 150, conc: 0.085, strands: 4, span: 5.5 },
  { mm: 200, conc: 0.118, strands: 5, span: 7.5 },
  { mm: 265, conc: 0.150, strands: 6, span: 10.0 },
  { mm: 320, conc: 0.178, strands: 7, span: 12.0 },
  { mm: 400, conc: 0.205, strands: 8, span: 14.5 },
] as const;

/** Load classes by the superimposed (live plus finishes) load the slab carries, in kN/m2. TABLE. */
export const HC_LOAD_CLASSES = [
  { key: "lc1", value: 1, label: "Light (up to 2.5 kN/m²)", strandFactor: 1.0, spanFactor: 1.0 },
  { key: "lc2", value: 2, label: "Medium (up to 5 kN/m²)", strandFactor: 1.3, spanFactor: 0.88 },
  { key: "lc3", value: 3, label: "Heavy (up to 7.5 kN/m²)", strandFactor: 1.6, spanFactor: 0.78 },
] as const;

/** The standard mix per m3 of concrete, from BCC (the sand, aggregate, cement and admixture columns). BCC. */
export const MIX = {
  sand_t_m3: 0.697,
  /** 3/8" (0.46) plus 3/4" (0.69) aggregate. */
  agg_t_m3: 1.15,
  cement_t_m3: 0.395,
  white_cement_t_m3: 0.4,
  msilica_t_m3: 0.025,
  hyperplast_l_m3: 5,
  flocrete_l_m3: 4,
} as const;

/** 12.7 mm strand, kg per metre. BCC (the strand column uses 0.775). */
export const STRAND_KG_M = 0.775;
