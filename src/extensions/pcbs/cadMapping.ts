import type { AccessoryRule, CadMappingConfig, ItemMap } from "@/lib/cad/config";

// PCBS's rules for reading a shop-drawing sheet into a product with a proposed bill of materials (docs/design/pcbs-cad-extraction.md, PCBS's
// answers of 2026-12-07). Everything here is DATA a later settings screen can edit; nothing is a code branch.
//
//   - One drawing is one product (one D365 item, made once). V2C-IPL-1001A and B are further sheets of it, V2C-IPL-1001R is its rebar drawing.
//     REQUIRED QTY is how many are produced; it never makes more items.
//   - IPL, SPL, PP ... are element types; MEP drawings are not products.
//   - The mix design is a semi-final item picked per strength; PCBS will send the mix codes, so the table is EMPTY until then and the concrete
//     line says "mix code needed".
//   - Item numbers of rebar and accessories will come from PCBS's item master. Until then only the rows that PCBS's own component map
//     (PCBS-BCC-component-map.xlsx, 2026-12-06) already names are filled in, each with its confidence; every other catalogue line shows
//     "code needed". A code is never guessed.

const rebar = (sku: string): ItemMap => ({ sku, uom: "t", factor: 0.001, confidence: "high", note: "Item from PCBS's component map, 12 m bars counted in tonnes" });
const loop = (n: number, sku: string): AccessoryRule => ({ id: `loop-${n}`, match: `\\bPVL[- ]?${n}\\b`, sku, label: `Connecting loop PVL ${n}`, uom: "Pcs", factor: 1, confidence: "high" });
const pipe = (n: number, sku: string): AccessoryRule => ({
  id: `pipe-${n}`, match: `\\b${n}\\s*mm\\s+CORRUGATED\\s+PIPE`, sku, label: `Corrugated pipe ${n} mm`, uom: "Pcs", factor: 1, confidence: "medium", stockLengthMm: 4000,
  note: "One item is a 4 m length, as PCBS's own BOMs count it (2 x 550 mm = 0.275 on PCBS-048264); PCBS to confirm the length",
});
const fixing = (id: string, match: string, sku: string, label: string): AccessoryRule => ({ id, match, sku, label, uom: "Pcs", factor: 1, confidence: "high" });
const mesh = (sku: string, label: string): ItemMap => ({ sku, label, uom: "Sheet", factor: 1, confidence: "medium", note: "Sheets of 2.5 x 5.6 m; the drawing gives the mesh size, not the number of sheets" });

export const PCBS_CAD_MAPPING: CadMappingConfig = {
  numbers: {
    // V2C-IPL-1001 | V2C-IPL-1001A | V2C-IPL-1001R | V2C-IPL-1001-C-EXTERNAL WALL (a file name with revision and description)
    pattern: "^(?<base>[A-Z0-9]+(?:-[A-Z0-9]+)*-\\d{2,6})(?<suffix>[A-Z])?(?:[-_ ]+(?<rev>[A-Z]{1,2})(?:[-_ ]+(?<tail>.+))?)?$",
    rebarSuffixes: ["R"],
    skipTypes: ["MEP"],
    typePattern: "-([A-Z]+)-\\d+$",
    knownTypes: ["IPL", "SPL", "PP", "STF", "PB", "SS", "STL", "SC", "SPN", "CN", "PSS", "PCO"],
  },
  checks: { densityTPerM3: 2.5, weightTolerancePct: 2 },
  mixByStrength: {},
  rebarByDia: { "6": rebar("0104000030"), "8": rebar("0104000003"), "10": rebar("0104000004"), "12": rebar("0104000005"), "16": rebar("0104000006"), "20": rebar("0104000007"), "25": rebar("0104000008") },
  meshBy: {
    "6@200": mesh("0104000016", "Wire mesh 6 mm, 200 x 200"),
    "8@200": mesh("0104000017", "Wire mesh 8 mm, 200 x 200"),
    "10@200": mesh("0104000044", "Wire mesh 10 mm, 200 x 200"),
    "5@150": mesh("0104000014", "Wire mesh 5 mm, 150 x 150"),
    "6@150": mesh("0104000034", "Wire mesh 6 mm, 150 x 150"),
  },
  accessories: [
    loop(60, "0105000024"), loop(80, "0105000019"), loop(100, "0105000020"), loop(120, "0105000025"),
    pipe(60, "0105000021"), pipe(50, "0105000022"), pipe(40, "0105000036"), pipe(70, "0105000023"),
    // Named by PCBS's own bills of materials for the same drawings (PCBS-048212, Jarir CJ-IPN-2024) and by the D365 item names.
    fixing("anchor-5t", "\\bHA-?5(?:\\.0)?\\s*T\\b", "0105000027", "Two hole anchor HAG-5"),
    fixing("anchor-2-5t", "\\bHA-?2\\.5\\s*T\\b", "0105000026", "Two hole anchor HAG-2.5"),
    fixing("socket-rd16", "\\bRD\\s?16\\b.*SOCKET", "0105000002", "Lifting socket Rd 16"),
    fixing("socket-rd20", "\\bRD\\s?20\\b.*SOCKET", "0105000004", "Lifting socket Rd 20"),
  ],
};
