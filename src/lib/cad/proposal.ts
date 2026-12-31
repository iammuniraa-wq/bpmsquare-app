import type { ConversionKind } from "@/lib/connectors/d365/itemPush/types";
import type { AccessoryRule, CadMappingConfig, ItemMap } from "./config";
import type { Confidence } from "./types";
import type { CatalogueLine, Cited, Evidence, Origin, PageRead, RebarRow, SheetRead, Spec, SpecNumberField, Title } from "./sheetTypes";

// From what the sheets say to a proposed product: its values, its bill of materials in three kinds of line (concrete from the volume and a mix,
// rebar from the rebar drawing, accessories from the material catalogue) and the checks that tell a person whether to trust it. Pure: the item
// codes come from the workspace's tables (CadMappingConfig) and an unmapped line says "code needed" instead of inventing one.
// docs/design/pcbs-cad-extraction.md section 3 and PCBS's answers of 2026-12-07.

export type LineKind = "concrete" | "rebar" | "mesh" | "accessory";
export type LineStatus = "mapped" | "code_needed" | "mix_needed" | "qty_needed";

export type BomProposalLine = {
  id: string;
  kind: LineKind;
  label: string;
  /** The words of the sheet this line comes from. */
  source: string;
  /** The quantity as read, in the unit of the sheet; null when the sheet does not give it. */
  qty: number | null;
  unit: string;
  sku: string | null;
  /** The quantity in the ERP item's own unit, when the line is mapped. */
  bom_qty: number | null;
  bom_uom: string | null;
  status: LineStatus;
  confidence: Confidence;
  origin: Origin;
  note?: string;
  evidence: Evidence[];
  /** Which drawing the evidence is on: the product's own sheet or its rebar drawing. A line stored before this was recorded has none. */
  read_from?: "main" | "rebar";
  edited?: boolean;
};

/** One product-specific unit conversion the sheet supports: one piece is `factor` of the kind's unit (area m2, volume m3, weight t). */
export type ConversionProposal = { id: ConversionKind; label: string; factor: number; unit: string; source: string; edited?: boolean };

export type CheckStatus = "pass" | "warn" | "fail" | "open";
export type Check = { id: string; label: string; status: CheckStatus; detail: string };

export type SourceRef = { drawing_id: string; drawing_no: string; revision_id: string; rev_label: string };

export type Edit = { path: string; value: number | string | null; by: string | null; at: string };

export type ProductProposal = {
  version: 1;
  base: string;
  type: string | null;
  sources: { main: SourceRef; sheets: SourceRef[]; rebar: SourceRef | null };
  title: Title;
  spec: Spec;
  lines: BomProposalLine[];
  /** What the sheet's per-piece area, volume and weight give as unit conversions. A stored proposal without it has none. */
  conversions?: ConversionProposal[];
  checks: Check[];
  /** Plain-words problems found while reading (a schedule row that could not be read, a catalogue item that is missing). */
  notes: string[];
  reader: "text" | "text+ai";
  /** The files the sheets were read from; a stored proposal without it was read from PDF sheets. */
  files?: { main: "pdf" | "dxf"; rebar: "pdf" | "dxf" | null };
  edits: Edit[];
  accepted: { by: string | null; at: string } | null;
  /** What a person ticked to go on: "spec.<field>" for a headline value, "line.<id>" for a bill of materials line. A stored proposal without it has none. */
  ticks?: string[];
};

const TICK_RE = /^(spec|line|conv)\.([A-Za-z0-9_-]{1,40})$/;

const CONVERSION_SPEC: Record<ConversionKind, { field: SpecNumberField; label: string; unit: string }> = {
  area: { field: "area_m2", label: "Area", unit: "m2" }, volume: { field: "volume_m3", label: "Volume", unit: "m3" }, weight: { field: "weight_t", label: "Weight", unit: "t" },
};
export const CONVERSION_KIND_IDS = Object.keys(CONVERSION_SPEC) as ConversionKind[];
export const CONVERSION_MAX_FACTOR = 100_000;

/** Why a value or line cannot be ticked, or null when it can. Only a mapped line (an item code and a quantity) and a value the sheet gave can go on. */
export function tickProblem(p: Pick<ProductProposal, "spec" | "lines"> & { conversions?: ConversionProposal[] }, key: string): string | null {
  const m = TICK_RE.exec(key);
  if (!m) return "That cannot be ticked";
  if (m[1] === "conv") return p.conversions?.some((c) => c.id === m[2] && c.factor > 0) ? null : "That conversion was not read from the sheet";
  if (m[1] === "spec") return EDITABLE_SPEC.includes(m[2] as SpecNumberField) && p.spec[m[2] as SpecNumberField] ? null : "That value was not read from the sheet";
  const line = p.lines.find((l) => l.id === m[2]);
  if (!line) return "That line is not on this product";
  if (line.status === "mapped" && line.sku && line.bom_qty !== null && line.bom_qty > 0) return null;
  return line.status === "qty_needed" ? "Give this line a quantity first (Edit), then tick it" : "Give this line an item code first (Edit), then tick it";
}

/** Every key that can be ticked now, in the order the screen shows them. */
export function tickableKeys(p: Pick<ProductProposal, "spec" | "lines"> & { conversions?: ConversionProposal[] }): string[] {
  return [...EDITABLE_SPEC.map((f) => `spec.${f}`), ...p.lines.map((l) => `line.${l.id}`), ...(p.conversions ?? []).map((c) => `conv.${c.id}`)].filter((k) => tickProblem(p, k) === null);
}

/** The ticks that still hold: a line that lost its code or quantity, or a value that is gone, is dropped. Order and uniqueness are kept. */
export function cleanTicks(p: Pick<ProductProposal, "spec" | "lines"> & { conversions?: ConversionProposal[] }, ticks: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const k of ticks ?? []) if (!out.includes(k) && tickProblem(p, k) === null) out.push(k);
  return out;
}

/** The lines a person ticked: the only ones that are written to the product and sent. */
export function tickedLines(p: Pick<ProductProposal, "lines" | "ticks">): BomProposalLine[] {
  const on = new Set(p.ticks ?? []);
  return p.lines.filter((l) => on.has(`line.${l.id}`) && l.status === "mapped" && !!l.sku && (l.bom_qty ?? 0) > 0);
}

/** The conversions a person ticked: the only ones written to the product, and sent when the workspace has switched that kind on. */
export function tickedConversions(p: Pick<ProductProposal, "conversions" | "ticks">): ConversionProposal[] {
  const on = new Set(p.ticks ?? []);
  return (p.conversions ?? []).filter((c) => on.has(`conv.${c.id}`) && c.factor > 0);
}

const round = (n: number, dp: number): number => { const f = 10 ** dp; return Math.round((n + Number.EPSILON) * f) / f; };

export const EDITABLE_SPEC: SpecNumberField[] = ["required_qty", "volume_m3", "area_m2", "weight_t"];

/** One piece in the unit of each value the sheet gives per piece. A person's change to the factor (path `conv.<kind>.factor`) sits on top. */
export function buildConversions(spec: Spec, edits: readonly Edit[]): ConversionProposal[] {
  const out: ConversionProposal[] = [];
  for (const kind of CONVERSION_KIND_IDS) {
    const d = CONVERSION_SPEC[kind];
    const v = spec[d.field];
    const edit = [...edits].reverse().find((e) => e.path === `conv.${kind}.factor` && typeof e.value === "number" && e.value > 0);
    if (!v && !edit) continue;
    const factor = edit ? (edit.value as number) : v!.value;
    if (!(factor > 0)) continue;
    out.push({ id: kind, label: `${d.label} per piece`, factor: round(factor, 6), unit: d.unit, source: v ? v.evidence.quote : "Entered by a person", ...(edit ? { edited: true } : {}) });
  }
  return out;
}

/** The page of the main sheet: the one whose title block carries the product's own number, else the first page that has a specification. */
function mainPage(sheet: SheetRead, base: string): PageRead | null {
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  return sheet.pages.find((p) => p.title.dwg_no && norm(p.title.dwg_no.value) === norm(base) && Object.keys(p.spec).length > 0)
    ?? sheet.pages.find((p) => Object.keys(p.spec).length > 0) ?? null;
}
const rebarPage = (sheet: SheetRead | null): PageRead | null => sheet?.pages.find((p) => p.rebar && p.rebar.rows.length > 0) ?? null;

// ── Lines ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function mapped(line: Omit<BomProposalLine, "sku" | "bom_qty" | "bom_uom" | "status" | "confidence"> & { qtyForBom: number | null }, m: ItemMap | undefined, fallback: { status: LineStatus; confidence: Confidence }): BomProposalLine {
  const { qtyForBom, ...rest } = line;
  if (!m || !m.sku.trim()) return { ...rest, sku: null, bom_qty: null, bom_uom: null, status: qtyForBom === null ? "qty_needed" : fallback.status, confidence: fallback.confidence };
  const bomQty = qtyForBom === null ? null : round(qtyForBom * m.factor, 4);
  return { ...rest, sku: m.sku.trim(), bom_qty: bomQty, bom_uom: m.uom, status: bomQty === null ? "qty_needed" : "mapped", confidence: m.confidence, note: [rest.note, m.note].filter(Boolean).join(". ") || undefined };
}

function concreteLines(spec: Spec, cfg: CadMappingConfig, origin: Origin): BomProposalLine[] {
  const volume = spec.volume_m3;
  if (!volume) return [];
  const fc = spec.fc_mpa?.value ?? null;
  const parts: { colour: string | null; volume: number; ev: Evidence }[] = [];
  const c1 = spec.colour1_volume_m3, c2 = spec.colour2_volume_m3;
  if (c1 && c2 && c2.value > 0) {
    parts.push({ colour: spec.colour1?.value ?? "colour 1", volume: c1.value, ev: c1.evidence }, { colour: spec.colour2?.value ?? "colour 2", volume: c2.value, ev: c2.evidence });
  } else parts.push({ colour: spec.colour1?.value ?? null, volume: volume.value, ev: volume.evidence });
  return parts.map((p, i) => {
    const key = fc === null ? null : (p.colour && cfg.mixByStrength[`${fc}:${p.colour.toUpperCase()}`] ? `${fc}:${p.colour.toUpperCase()}` : `${fc}`);
    const map = key ? cfg.mixByStrength[key] : undefined;
    const label = `Concrete${fc !== null ? ` ${fc} MPa` : ""}${p.colour && parts.length > 1 ? `, ${p.colour.toLowerCase()}` : ""}`;
    const line = mapped({
      id: parts.length > 1 ? `concrete-${i + 1}` : "concrete", kind: "concrete", label, source: p.ev.quote, qty: p.volume, unit: "m3", origin: p.ev.origin === "text" ? origin : p.ev.origin,
      evidence: [p.ev, ...(spec.fc_mpa ? [spec.fc_mpa.evidence] : [])], read_from: "main", qtyForBom: p.volume,
    }, map, { status: "mix_needed", confidence: "low" });
    return line.status === "code_needed" ? { ...line, status: "mix_needed" } : line;
  });
}

function rebarLines(rows: RebarRow[], cfg: CadMappingConfig, origin: Origin): BomProposalLine[] {
  const byDia = new Map<number, RebarRow[]>();
  for (const r of rows) byDia.set(r.dia_mm, [...(byDia.get(r.dia_mm) ?? []), r]);
  return [...byDia.entries()].sort((a, b) => a[0] - b[0]).map(([dia, list]) => {
    const kg = round(list.reduce((t, r) => t + r.weight_kg, 0), 2);
    return mapped({
      id: `rebar-${dia}`, kind: "rebar", label: `Rebar Ø${dia} mm`, source: `${list.length} schedule row${list.length === 1 ? "" : "s"}, ${kg} kg`, qty: kg, unit: "kg",
      origin: list.some((r) => r.evidence.origin === "ai") ? "ai" : origin, evidence: list.map((r) => r.evidence), read_from: "rebar", qtyForBom: kg,
    }, cfg.rebarByDia[String(dia)], { status: "code_needed", confidence: "low" });
  });
}

function meshLines(page: PageRead | null, specPage: PageRead | null, cfg: CadMappingConfig, hasRebarDrawing: boolean, origin: Origin): BomProposalLine[] {
  const notes = [...(page?.mesh ?? []).map((m) => ({ ...m, read_from: "rebar" as const })), ...(specPage?.mesh ?? []).map((m) => ({ ...m, read_from: "main" as const }))];
  const seen = new Set<string>();
  const out: BomProposalLine[] = [];
  for (const m of notes) {
    const key = m.dia_mm !== null && m.spacing_mm !== null ? `${m.dia_mm}@${m.spacing_mm}` : m.text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(mapped({
      id: `mesh-${key.replace(/[^A-Za-z0-9]+/g, "x")}`, kind: "mesh", label: `Mesh ${m.dia_mm !== null ? `Ø${m.dia_mm}` : ""}${m.spacing_mm !== null ? `@${m.spacing_mm}` : ""} ${m.ref ?? ""}`.replace(/\s+/g, " ").trim(),
      source: m.evidence.quote, qty: null, unit: "sheet", origin: m.evidence.origin === "text" ? origin : m.evidence.origin, evidence: [m.evidence], read_from: m.read_from, qtyForBom: null,
      note: "The mesh is not in the schedule weight: its quantity is needed",
    }, cfg.meshBy[key], { status: "qty_needed", confidence: "low" }));
  }
  if (out.length === 0 && hasRebarDrawing && specPage?.spec.mesh_spec) {
    out.push({
      id: "mesh-unknown", kind: "mesh", label: "Mesh (sizes not read)", source: specPage.spec.mesh_spec.evidence.quote, qty: null, unit: "sheet", sku: null, bom_qty: null, bom_uom: null,
      status: "qty_needed", confidence: "low", origin: origin, note: "The sheet names a mesh standard but no mesh size was found in its text. Read the sheet with the model, or enter the quantity",
      evidence: [specPage.spec.mesh_spec.evidence], read_from: "main",
    });
  }
  return out;
}

// A straight bar in the catalogue ("2 Ø16mm DOWEL BAR, L=880mm  2 PCS") is rebar. Its BOM quantity is its weight (steel at 7850 kg/m³), because
// the rebar items are held by weight; counting it in pieces made people convert by hand.
const BAR = /(?:Ø|%%C|\bDIA\.?\s*)(\d{1,2})\s*(?:MM)?\b.*?\bL\s*=\s*(\d{2,5})\s*MM\b/i;
export const barKgPerM = (diaMm: number): number => (Math.PI / 4) * diaMm * diaMm * 1e-6 * 7850;

function barLine(r: CatalogueLine, i: number, cfg: CadMappingConfig, origin: Origin): BomProposalLine | null {
  const m = BAR.exec(r.text);
  if (!m || !(r.qty > 0) || !/^(pcs?|nos?\.?|no\.?)$/i.test(r.unit.trim())) return null;
  const dia = Number(m[1]), metres = Number(m[2]) / 1000;
  if (dia < 6 || dia > 40) return null;
  const kg = round(r.qty * metres * barKgPerM(dia), 2);
  return mapped({
    id: `acc-${r.no ?? i + 1}`, kind: "rebar", label: r.text, source: `${r.qty} pcs × ${metres} m × ${round(barKgPerM(dia), 3)} kg/m (Ø${dia}) = ${kg} kg`, qty: kg, unit: "kg",
    origin: r.evidence.origin === "text" ? origin : r.evidence.origin, evidence: [r.evidence], read_from: "main", qtyForBom: kg,
  }, cfg.rebarByDia[String(dia)], { status: "code_needed", confidence: "low" });
}

// A cut piece of an item held in stock lengths ("2 Ø70mm CORRUGATED PIPE, L=550mm  2 PCS", pipe sold in 4 m lengths) goes to the BOM as its share
// of a stock length; two pieces would otherwise order two whole lengths.
const CUT = /\bL\s*=\s*(\d{2,5})\s*MM\b/i;

function cutLine(r: CatalogueLine, i: number, rule: AccessoryRule, origin: Origin): BomProposalLine | null {
  const m = CUT.exec(r.text);
  if (!rule.stockLengthMm || !m || !(r.qty > 0) || !/^(pcs?|nos?\.?|no\.?)$/i.test(r.unit.trim())) return null;
  const piece = Number(m[1]) / 1000, stock = rule.stockLengthMm / 1000;
  const metres = round(r.qty * piece, 3), share = round(metres / stock, 4);
  return mapped({
    id: `acc-${r.no ?? i + 1}`, kind: "accessory", label: r.text, source: `${r.qty} pcs × ${piece} m = ${metres} m; one item is ${stock} m, so ${share} ${rule.uom}`, qty: metres, unit: "m",
    origin: r.evidence.origin === "text" ? origin : r.evidence.origin, evidence: [r.evidence], read_from: "main", qtyForBom: share,
  }, rule, { status: "code_needed", confidence: "low" });
}

function accessoryLines(rows: CatalogueLine[], cfg: CadMappingConfig, origin: Origin): BomProposalLine[] {
  return rows.map((r, i) => {
    const rule = cfg.accessories.find((a) => { try { return new RegExp(a.match, "i").test(r.text); } catch { return false; } });
    const bar = rule ? null : barLine(r, i, cfg, origin);
    if (bar) return bar;
    const cut = rule ? cutLine(r, i, rule, origin) : null;
    if (cut) return cut;
    return mapped({
      id: `acc-${r.no ?? i + 1}`, kind: "accessory", label: r.text, source: r.evidence.quote, qty: r.qty, unit: r.unit, origin: r.evidence.origin === "text" ? origin : r.evidence.origin,
      evidence: [r.evidence], read_from: "main", qtyForBom: r.qty > 0 ? r.qty : null,
    }, rule, { status: "code_needed", confidence: "low" });
  });
}

// ── Checks ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export function runChecks(p: Pick<ProductProposal, "spec" | "lines" | "title" | "base" | "type" | "notes">, cfg: CadMappingConfig, ctx: { hasRebarDrawing: boolean; rebar: { rows: RebarRow[]; total: Cited<number> | null } | null; registerRev: string | null; catalogue: CatalogueLine[] }): Check[] {
  const checks: Check[] = [];
  const { spec } = p;
  const vol = spec.volume_m3?.value, wt = spec.weight_t?.value;

  if (vol === undefined || wt === undefined) {
    checks.push({ id: "weight", label: "Weight against volume", status: "open", detail: "The volume or the weight is not on the sheet, so it cannot be checked" });
  } else {
    const expected = round(vol * cfg.checks.densityTPerM3, 3);
    const diff = Math.abs(wt - expected);
    const tol = (expected * cfg.checks.weightTolerancePct) / 100;
    checks.push({
      id: "weight", label: "Weight against volume", status: diff <= tol + 1e-9 ? "pass" : "fail",
      detail: diff <= tol + 1e-9 ? `${wt} t is ${vol} m3 at ${cfg.checks.densityTPerM3} t/m3 within ${cfg.checks.weightTolerancePct}%` : `The sheet says ${wt} t but ${vol} m3 at ${cfg.checks.densityTPerM3} t/m3 is ${expected} t (allowed difference ${round(tol, 3)} t)`,
    });
  }

  if (!ctx.hasRebarDrawing || !ctx.rebar) {
    checks.push({ id: "rebar_drawing", label: "Rebar drawing", status: "warn", detail: "No rebar drawing of this product is in the register, so the bill of materials has no rebar" });
    checks.push({ id: "rebar_sum", label: "Rebar rows add up", status: "open", detail: "There is no rebar schedule to add up" });
  } else {
    checks.push({ id: "rebar_drawing", label: "Rebar drawing", status: "pass", detail: `${ctx.rebar.rows.length} schedule rows read` });
    const sum = round(ctx.rebar.rows.reduce((t, r) => t + r.weight_kg, 0), 2);
    if (!ctx.rebar.total) checks.push({ id: "rebar_sum", label: "Rebar rows add up", status: "open", detail: `The rows add up to ${sum} kg but the sheet states no total` });
    else {
      const total = ctx.rebar.total.value;
      const tol = Math.max(0.05, total * 0.001);
      checks.push({ id: "rebar_sum", label: "Rebar rows add up", status: Math.abs(sum - total) <= tol ? "pass" : "fail", detail: Math.abs(sum - total) <= tol ? `The rows add up to ${sum} kg, as the sheet states` : `The rows add up to ${sum} kg but the sheet states ${total} kg` });
    }
    const off = ctx.rebar.rows.filter((r) => Math.abs(r.qty * r.unit_wt_kg - r.weight_kg) > r.qty * 0.006 + 0.05);
    if (off.length > 0) checks.push({ id: "rebar_rows", label: "Rebar rows consistent", status: "warn", detail: `${off.length} row${off.length === 1 ? "" : "s"} where quantity times unit weight is not the weight: ${off.slice(0, 3).map((r) => r.evidence.quote).join("; ")}` });
  }

  const bad = ctx.catalogue.filter((c) => !(c.qty > 0));
  checks.push({
    id: "catalogue_qty", label: "Catalogue quantities", status: ctx.catalogue.length === 0 ? "open" : bad.length === 0 ? "pass" : "fail",
    detail: ctx.catalogue.length === 0 ? "No material catalogue was read" : bad.length === 0 ? `${ctx.catalogue.length} lines, every quantity above zero` : `Quantity is not above zero on: ${bad.map((b) => b.text).join(", ")}`,
  });

  const concrete = p.lines.filter((l) => l.kind === "concrete");
  const noMix = concrete.filter((l) => l.status === "mix_needed" || !l.sku);
  checks.push({
    id: "mix", label: "Mix code", status: concrete.length === 0 ? "open" : noMix.length === 0 ? "pass" : "warn",
    detail: concrete.length === 0 ? "There is no concrete volume to give a mix to" : noMix.length === 0 ? "Every concrete line has a mix code" : `Mix code needed for ${spec.fc_mpa ? `${spec.fc_mpa.value} MPa` : "this strength"}`,
  });

  const lines = p.lines.filter((l) => l.kind !== "concrete");
  const unmapped = lines.filter((l) => l.status === "code_needed");
  const noQty = lines.filter((l) => l.status === "qty_needed");
  checks.push({
    id: "mapped", label: "Every line mapped", status: unmapped.length === 0 && noQty.length === 0 ? "pass" : "warn",
    detail: unmapped.length === 0 && noQty.length === 0 ? `All ${lines.length} lines have an item code and a quantity` : [unmapped.length ? `${unmapped.length} need an item code` : "", noQty.length ? `${noQty.length} need a quantity` : ""].filter(Boolean).join(", "),
  });

  checks.push({
    id: "required_qty", label: "Production quantity", status: spec.required_qty ? "pass" : "warn",
    detail: spec.required_qty ? `${spec.required_qty.value} to produce (it does not change how many items are made)` : "REQUIRED QTY was not found; 1 is assumed",
  });

  const printed = p.title.dwg_no?.value;
  if (printed && printed.replace(/\s+/g, "").toUpperCase() !== p.base.replace(/\s+/g, "").toUpperCase()) checks.push({ id: "number", label: "Drawing number", status: "warn", detail: `The sheet's title block says ${printed}, the register says ${p.base}` });
  if (p.title.rev && ctx.registerRev && p.title.rev.value.toUpperCase() !== ctx.registerRev.toUpperCase()) checks.push({ id: "revision", label: "Revision", status: "warn", detail: `The sheet's title block says revision ${p.title.rev.value}, the register has ${ctx.registerRev}` });
  if (p.type && cfg.numbers.knownTypes.length > 0 && !cfg.numbers.knownTypes.map((t) => t.toUpperCase()).includes(p.type.toUpperCase())) checks.push({ id: "type", label: "Element type", status: "warn", detail: `${p.type} is not one of the known element types` });
  for (const n of p.notes) checks.push({ id: `note-${checks.length}`, label: "Reading", status: "warn", detail: n });
  return checks;
}

/** The worst state of a list of checks, for the short table: fail beats warn beats open beats pass. */
export function overallStatus(checks: readonly Check[]): CheckStatus {
  for (const s of ["fail", "warn", "open"] as const) if (checks.some((c) => c.status === s)) return s;
  return "pass";
}

// ── The proposal ───────────────────────────────────────────────────────────────────────────────────────────────────

export type BuildInput = {
  cfg: CadMappingConfig;
  base: string;
  typeCode: string | null;
  main: { ref: SourceRef; read: SheetRead };
  sheets: SourceRef[];
  rebar: { ref: SourceRef; read: SheetRead } | null;
  edits?: Edit[];
  accepted?: ProductProposal["accepted"];
  ticks?: string[];
};

export function buildProposal(i: BuildInput): ProductProposal | null {
  const page = mainPage(i.main.read, i.base);
  if (!page) return null;
  const rp = rebarPage(i.rebar?.read ?? null);
  const origin: Origin = i.main.read.reader === "text" ? "text" : "ai";
  const notes = [...page.notes, ...(rp?.notes ?? [])];
  const catalogue = page.catalogue.length > 0 ? page.catalogue : i.main.read.pages.find((p) => p.catalogue.length > 0)?.catalogue ?? [];

  // The user's edits sit on top of what was read; they are re-applied every time the sheets are read again.
  const spec: Spec = { ...page.spec };
  const edits = (i.edits ?? []).filter((e) => e.path.startsWith("spec.") || e.path.startsWith("line.") || e.path.startsWith("conv.") || e.path.startsWith("manual."));
  for (const e of edits) {
    const f = e.path.slice(5) as SpecNumberField;
    if (e.path.startsWith("spec.") && EDITABLE_SPEC.includes(f) && typeof e.value === "number") spec[f] = { value: e.value, evidence: { page: spec[f]?.evidence.page ?? page.page, quote: spec[f]?.evidence.quote ?? "Entered by a person", origin: "user" } };
  }

  let lines: BomProposalLine[] = [
    ...concreteLines(spec, i.cfg, origin),
    ...(rp?.rebar ? rebarLines(rp.rebar.rows, i.cfg, i.rebar!.read.reader === "text" ? "text" : "ai") : []),
    ...meshLines(rp, page, i.cfg, !!rp, origin),
    ...accessoryLines(catalogue, i.cfg, origin),
    ...manualLines(edits),
  ];
  lines = applyLineEdits(lines, edits, i.cfg);

  const base: ProductProposal = {
    version: 1, base: i.base, type: i.typeCode, sources: { main: i.main.ref, sheets: i.sheets, rebar: i.rebar?.ref ?? null }, title: page.title, spec, lines, conversions: buildConversions(spec, edits), checks: [], notes,
    reader: i.main.read.reader === "text" && (i.rebar?.read.reader ?? "text") === "text" ? "text" : "text+ai",
    files: { main: i.main.read.file ?? "pdf", rebar: i.rebar ? i.rebar.read.file ?? "pdf" : null },
    edits: i.edits ?? [], accepted: i.accepted ?? null, ticks: [],
  };
  base.ticks = cleanTicks(base, i.ticks);
  base.checks = runChecks(base, i.cfg, { hasRebarDrawing: !!rp?.rebar, rebar: rp?.rebar ?? null, registerRev: i.main.ref.rev_label, catalogue });
  return base;
}

/** A line a person added by hand: an edit at `manual.<id>` whose value is the JSON of { label, sku, qty, unit }. It is kept whenever the sheets are read again. */
export const MANUAL_ID_RE = /^m[a-z0-9]{3,12}$/;
export type ManualLine = { label: string; sku: string | null; qty: number | null; unit: string };

function manualLines(edits: Edit[]): BomProposalLine[] {
  const out: BomProposalLine[] = [];
  for (const e of edits) {
    const m = /^manual\.([^.]+)$/.exec(e.path);
    if (!m || typeof e.value !== "string") continue;
    let v: Partial<ManualLine>;
    try { v = JSON.parse(e.value) as Partial<ManualLine>; } catch { continue; }
    const qty = typeof v.qty === "number" && v.qty > 0 ? v.qty : null;
    const sku = typeof v.sku === "string" && v.sku ? v.sku : null;
    const unit = typeof v.unit === "string" && v.unit ? v.unit : "pc";
    out.push({
      id: m[1], kind: "accessory", label: typeof v.label === "string" && v.label ? v.label : sku ?? "Added line", source: "Added by a person", qty, unit, sku,
      bom_qty: sku && qty ? qty : null, bom_uom: sku ? unit : null, status: !qty ? "qty_needed" : sku ? "mapped" : "code_needed", confidence: "high", origin: "user", evidence: [], edited: true,
    });
  }
  return out;
}

function applyLineEdits(lines: BomProposalLine[], edits: Edit[], cfg: CadMappingConfig): BomProposalLine[] {
  const known = (sku: string): ItemMap | undefined => [...Object.values(cfg.rebarByDia), ...Object.values(cfg.meshBy), ...Object.values(cfg.mixByStrength), ...cfg.accessories].find((m) => m.sku === sku);
  return lines.map((l) => {
    let out = l;
    for (const e of edits) {
      const m = /^line\.([^.]+)\.(sku|qty)$/.exec(e.path);
      if (!m || m[1] !== l.id) continue;
      if (m[2] === "sku") {
        const sku = typeof e.value === "string" ? e.value.trim() : "";
        const map = sku ? known(sku) : undefined;
        const qty = out.qty;
        out = sku
          ? { ...out, sku, bom_uom: map?.uom ?? out.unit, bom_qty: qty === null ? null : round(qty * (map?.factor ?? 1), 4), status: qty === null ? "qty_needed" : "mapped", confidence: "high", origin: "user", edited: true }
          : { ...out, sku: null, bom_qty: null, bom_uom: null, status: out.kind === "concrete" ? "mix_needed" : qty === null ? "qty_needed" : "code_needed", confidence: "low", edited: true };
      } else if (typeof e.value === "number" && e.value > 0) {
        const factor = out.qty && out.bom_qty ? out.bom_qty / out.qty : 1;
        out = { ...out, qty: e.value, bom_qty: out.sku ? round(e.value * factor, 4) : null, status: out.sku ? "mapped" : out.kind === "concrete" ? "mix_needed" : "code_needed", origin: "user", edited: true };
      }
    }
    return out;
  });
}

/** Everything the short table shows for one product. */
export function summaryOf(p: ProductProposal): { required_qty: number | null; volume_m3: number | null; weight_t: number | null; area_m2: number | null; status: CheckStatus; needs: number } {
  return {
    required_qty: p.spec.required_qty?.value ?? null, volume_m3: p.spec.volume_m3?.value ?? null, weight_t: p.spec.weight_t?.value ?? null, area_m2: p.spec.area_m2?.value ?? null,
    status: overallStatus(p.checks), needs: p.lines.filter((l) => l.status !== "mapped").length,
  };
}
