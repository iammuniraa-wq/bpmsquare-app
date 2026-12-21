import type { ComponentLine, ElementItemConfig } from "@/lib/elementItems/types";

// PCBS's rules for turning a released precast element into a finished item with a bill of materials and a route proposal.
// Source: the client's own take-off workbook BCC.xlsx (sheet C20M-MO-PRECAST, 96 elements) and the column-to-item map made from it
// (PCBS-BCC-component-map.xlsx, 2026-12-06). This is only the STARTING SET: a workspace admin edits it on the project's Items tab and the
// edited copy is kept in tenants.config.element_items, so a change of mix design is data, never a deploy.
//
// How the workbook builds its quantities, which is what the rules repeat (all per ONE piece of the element):
//   sand 0.697 t/m3, 3/8" Summan aggregate 0.46 t/m3, 3/4" Summan aggregate 0.69 t/m3, grey cement 0.395 t/m3, white cement 0.4 t/m3 of
//   white concrete, micro silica 25 kg/m3, Hyper Plast 5 l/m3, Flocrete 4 l/m3, man-hours 20 per m3. Rebar (kg per diameter), anchors,
//   sockets, wire loops, strands, pipes, polystyrene sheets, wire mesh, spacers and chamfers are typed or computed per element in the
//   workbook, so they are read from the same schedule column ("schedule column" basis), not guessed from the volume.
//
// Confidence follows the component map: high = one clear F&O item; medium = a likely item PCBS should confirm (it is used, flagged);
// low or none = no item yet: the line has no item number, is reported as "needs an item code from PCBS" and is never written.

const H = (attr: string): Pick<ComponentLine, "basis" | "attr"> => ({ basis: "attr", attr });

const mix: ComponentLine[] = [
  { id: "sand", label: "Sand (dune sand)", sku: "0101020001", basis: "per_m3", qty: 0.697, uom: "t", confidence: "medium", note: "Dune sand or blasting sand (0101020002)?" },
  { id: "agg-38-summan", label: "Aggregate 3/8\" Summan", sku: "0101010003", basis: "per_m3", qty: 0.46, uom: "t", confidence: "high" },
  { id: "agg-34-summan", label: "Aggregate 3/4\" Summan", sku: "0101010002", basis: "per_m3", qty: 0.69, uom: "t", confidence: "high" },
  { id: "cement-grey", label: "Grey cement (OPC)", sku: "0101030003", basis: "per_m3", qty: 0.395, uom: "t", confidence: "medium", note: "Which grey cement item: 0101030003, 0101030001 or 0101030005?" },
  { id: "cement-white", label: "White cement", sku: "0101030002", ...H("VOL. (m³) WHITE"), qty: 0.4, uom: "t", confidence: "medium", note: "Two white cement items have the same name: 0101030002 or 0101030004?" },
  { id: "micro-silica", label: "Micro silica", sku: "0101040017", basis: "per_m3", qty: 0.025, uom: "t", confidence: "high" },
  { id: "hyper-plast", label: "Hyper Plast ES915", sku: "0101040021", basis: "per_m3", qty: 5, uom: "l", confidence: "high" },
  { id: "flocrete", label: "Flocrete AC 100 admixture", sku: "0101040022", basis: "per_m3", qty: 4, uom: "l", confidence: "high" },
];

// qty on a schedule-column line is the factor into the component's unit: kg -> t is 0.001, a count is 1.
const fromSchedule: ComponentLine[] = [
  { id: "anchor-25", label: "Two-hole anchor 2.5 t", sku: "0105000026", ...H("TWO HOLE ANCHOR 2.5"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "anchor-5", label: "Two-hole anchor 5 t", sku: "0105000027", ...H("TWO HOLE ANCHOR 5"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "anchor-75", label: "Two-hole anchor 7.5 t", sku: "0105000028", ...H("TWO HOLE ANCHOR 7.5"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "socket-12", label: "Lifting socket RD12", sku: "0105000001", ...H("SOCKET RD12"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "socket-16", label: "Lifting socket RD16", sku: "0105000002", ...H("SOCKET RD16"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "socket-24", label: "Lifting socket RD24", sku: "0105000005", ...H("SOCKET RD24"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "strand-953", label: "PC strand 9.53 mm", sku: "0104000002", ...H("θ9.53 mm STRAND (TONS)"), qty: 1, uom: "t", confidence: "medium", note: "Normal or baby coil (0104000050)?" },
  { id: "strand-127", label: "PC strand 12.7 mm", sku: "0104000001", ...H("θ12.7 mm STRAND (TONS)"), qty: 1, uom: "t", confidence: "medium", note: "Which 12.7 mm item: 0104000001 or 0104000052?" },
  { id: "loop-60", label: "Connecting loop PVL 60", sku: "0105000024", ...H("θ6mm WIRE LOOP PEIKKO PVL 60"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "loop-80", label: "Connecting loop PVL 80", sku: "0105000019", ...H("θ6mm WIRE LOOP PEIKKO PVL 80"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "loop-100", label: "Connecting loop PVL 100", sku: "0105000020", ...H("θ6mm WIRE LOOP PEIKKO PVL 100"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "loop-120", label: "Connecting loop PVL 120", sku: "0105000025", ...H("θ6mm WIRE LOOP PEIKKO PVL 120"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "pipe-60", label: "Corrugated pipe 60 mm", sku: "0105000021", ...H("CORR. PIPE θ60"), qty: 1, uom: "Pcs", confidence: "medium", note: "The sheet shows fractions: pieces or metres?" },
  { id: "pipe-50", label: "Corrugated pipe 50 mm", sku: "0105000022", ...H("CORR. PIPE θ50"), qty: 1, uom: "Pcs", confidence: "medium", note: "Pieces or metres?" },
  { id: "pipe-40", label: "Corrugated pipe 40 mm", sku: "0105000036", ...H("CORR. PIPE θ40"), qty: 1, uom: "Pcs", confidence: "medium", note: "Pieces or metres?" },
  { id: "poly-50", label: "Extruded polystyrene 50 mm", sku: "0102000006", ...H("EXTRUDE POLYSTERENE (32-35kg/m3) 50mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "poly-100", label: "Extruded polystyrene 100 mm", sku: "0102000008", ...H("EXTRUDE POLYSTERENE (32-35kg/m3) 100mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "pdm-120", label: "Steel diagonal tie PDM 120", sku: "0104000046", ...H("PEIKKO PDM 120 (pcs)"), qty: 1, uom: "Pcs", confidence: "medium", note: "Is PDMM 120-3000 HDG the same part as PDM 120?" },
  { id: "mesh-150-5", label: "Wire mesh 5 mm, 150 x 150", sku: "0104000014", ...H("2.5m x 5.6m WWF x 150²mm θ5mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "mesh-150-6", label: "Wire mesh 6 mm, 150 x 150", sku: "0104000034", ...H("2.5m x 5.6m WWF x 150²mm θ6mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "mesh-200-6", label: "Wire mesh 6 mm, 200 x 200", sku: "0104000016", ...H("2.5m x 5.6m WWF x 200²mm θ6mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "mesh-200-8", label: "Wire mesh 8 mm, 200 x 200", sku: "0104000017", ...H("2.5m x 5.6m WWF x 200²mm θ8mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "mesh-200-10", label: "Wire mesh 10 mm, 200 x 200", sku: "0104000044", ...H("2.5m x 5.6m WWF x 200²mm θ10mm"), qty: 1, uom: "Sheet", confidence: "high" },
  { id: "rebar-6", label: "Steel rebar 6 mm x 12 m", sku: "0104000030", ...H("θ6 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "rebar-8", label: "Steel rebar 8 mm x 12 m", sku: "0104000003", ...H("θ8 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "rebar-10", label: "Steel rebar 10 mm x 12 m", sku: "0104000004", ...H("θ10 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "rebar-12", label: "Steel rebar 12 mm x 12 m", sku: "0104000005", ...H("θ12 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "rebar-16", label: "Steel rebar 16 mm x 12 m", sku: "0104000006", ...H("θ16 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "rebar-20", label: "Steel rebar 20 mm x 12 m", sku: "0104000007", ...H("θ20 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "rebar-25", label: "Steel rebar 25 mm x 12 m", sku: "0104000008", ...H("θ25 mm x 12 m (Kgs)"), qty: 0.001, uom: "t", confidence: "high" },
  { id: "tie-wire", label: "Steel tie wire #22", sku: "0104000022", ...H("Tie Wire #22 (ROLL)"), qty: 1, uom: "Roll", confidence: "high" },
  { id: "spacer-white", label: "Chair spacer 30 mm (white)", sku: "0105000010", ...H("30 CH SPACER (WHITE) (PCS)"), qty: 1, uom: "Pcs", confidence: "high" },
  { id: "spacer-black", label: "Chair spacer 30 mm (black)", sku: "", ...H("30 CH SPACER (BLACK) (PCS)"), qty: 1, uom: "Pcs", confidence: "low", note: "F&O has no black 30 mm chair spacer (closest: clip spacer 0105000012, wheel spacer 0105000016). Which item?" },
  { id: "spacer-clip", label: "Clip spacer 30 mm (black)", sku: "0105000012", ...H("30 CLIP SPACER (BLACK)"), qty: 1, uom: "Pcs", confidence: "high", note: "The workbook states no unit for this column; pieces assumed." },
  { id: "chamfer", label: "Plastic chamfer 10 x 10", sku: "0204000004", ...H("PLASTIC CHAMFER (10mm) (PCS)"), qty: 1, uom: "Pcs", confidence: "medium", note: "The sheet shows fractions: pieces or metres?" },
];

export const PCBS_ELEMENT_ITEMS: ElementItemConfig = {
  item_group: "Precast",
  uom: "Pcs",
  // P26/29-C20M-MO-IPL-1001 -> IPL; hollow core carries its thickness, P26/29-C20M-HC20-2001 -> HC
  type_code_pattern: "-([A-Z]+)\\d*-\\d+[A-Z]?$",
  // PCBS has not told us what the codes mean (question 9 of the component map); each shows as its own code until they do.
  types: { IPL: "", SPL: "", PP: "", STF: "", PB: "", SS: "", STL: "", SC: "", SPN: "", CN: "", PSS: "", PCO: "" },
  dim_attrs: ["HEIGHT (m)", "WIDTH (m)", "THICK (m)"],
  sets: [
    { id: "mix", label: "Concrete mix, per m3 of the element", types: ["*"], lines: mix },
    { id: "schedule", label: "Reinforcement, embeds and accessories, from the element's own schedule columns", types: ["*"], lines: fromSchedule },
  ],
  operations: [
    { id: "pc-form", name: "PC Form", types: ["*", "!HC", "!HCS"], basis: "per_m3", hours: 20, route_group: "RT", note: "D365: 20 route hours per m3 (boundary wall columns 27, beams and footings 31: set those in D365 before approving the route)." },
    { id: "hole-form", name: "Hole form", types: ["HC", "HCS"], basis: "per_m2", hours: 0.218, route_group: "RT", note: "D365: 0.218 route hours per m2 of hollow-core slab, whatever the thickness." },
  ],
};
