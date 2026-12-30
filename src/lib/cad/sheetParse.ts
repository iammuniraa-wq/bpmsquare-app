import { buildLines, type PdfTextItem, type TextLine } from "@/lib/drawings/pdfText";
import type { CatalogueLine, Cited, Evidence, MeshNote, PageRead, RebarRow, RevisionRowRead, SheetRead, Spec, Title } from "./sheetTypes";

// The deterministic reading of a plotted shop-drawing sheet: the specification table, the material catalogue, the title block and the
// revisions table of a product sheet, and the bending schedule of a rebar sheet. It works on the positioned strings of the PDF's text layer
// (src/lib/drawings/pdfText.ts), never on pixels, and keeps for every value the page, the line it was printed on and where. What it does not
// find it says (misses), so the model is asked about those and only those. Pure.

const num = (s: string): number => Number(s.replace(/,/g, ""));
const NUMERIC = /^\d+(?:\.\d+)?$/;

export const unitOf = (raw: string): string | null => {
  const u = raw.replace(/\./g, "").trim().toLowerCase();
  if (/^(pcs|pc|nos|no|ea|each)$/.test(u)) return "pcs";
  if (/^m[²2]$/.test(u)) return "m2";
  if (/^m[³3]$/.test(u)) return "m3";
  if (/^(m|lm|rm)$/.test(u)) return "m";
  if (/^(kg|kgs)$/.test(u)) return "kg";
  if (/^(t|ton|tons|tonne|tonnes)$/.test(u)) return "t";
  if (/^(set|sets)$/.test(u)) return "set";
  return null;
};

const ev = (line: TextLine, quote?: string): Evidence => ({ page: line.page, quote: (quote ?? line.text).slice(0, 300), region: line.bbox.map((v) => Math.round(v)) as [number, number, number, number], origin: "text" });
const cite = <T,>(value: T, line: TextLine, quote?: string): Cited<T> => ({ value, evidence: ev(line, quote) });

// ── The product sheet ──────────────────────────────────────────────────────────────────────────────────────────────

const MATERIAL_ROW = /^(?:(\d{1,2})\s+)?(.+?)\s+(\d+(?:\.\d+)?)\s+([A-Za-z²³0-9.]{1,6})$/;

export function readSpec(lines: TextLine[], spec: Spec): void {
  const set = <K extends keyof Spec>(k: K, v: Spec[K]) => { if (spec[k] === undefined) spec[k] = v; };
  // Sheets that print "COLOUR:-" without a number: the first such row is colour 1, the next colour 2.
  let unnumbered = 0;
  for (const l of lines) {
    const t = l.text;
    let m: RegExpExecArray | null;
    if ((m = /REQUIRED\s+QTY\.?\s*:?\s*-?\s*(\d+)\b/i.exec(t))) set("required_qty", cite(num(m[1]), l, m[0]));
    if ((m = /\bAREA\s*[=:]?\s*(\d+(?:\.\d+)?)\s*m[²2]/i.exec(t))) set("area_m2", cite(num(m[1]), l, m[0]));
    if ((m = /\bWEIGHT\s*[=:]?\s*(\d+(?:\.\d+)?)\s*(ton|tons|t|kg)\b/i.exec(t))) set("weight_t", cite(/kg/i.test(m[2]) ? num(m[1]) / 1000 : num(m[1]), l, m[0]));
    if ((m = /CONCRE(?:TE|\.)?\s*VOL(?:UME|\.)?\s*[=:]?\s*(\d+(?:\.\d+)?)/i.exec(t))) set("volume_m3", cite(num(m[1]), l, m[0]));
    if ((m = /INSULATION\s*[=:]?\s*(\d+(?:\.\d+)?)\s*m[²2]/i.exec(t))) set("insulation_m2", cite(num(m[1]), l, m[0]));
    if ((m = /COLOU?R-?\s*1\s+(\S+)(?:\s+VOLUME\s+(\d+(?:\.\d+)?))?/i.exec(t))) {
      if (!/^-+$/.test(m[1])) set("colour1", cite(m[1].toUpperCase(), l, m[0]));
      if (m[2]) set("colour1_volume_m3", cite(num(m[2]), l, m[0]));
    }
    if ((m = /COLOU?R-?\s*2\s+(\S+)(?:\s+VOLUME\s+(\d+(?:\.\d+)?))?/i.exec(t))) {
      if (!/^-+$/.test(m[1]) && !/^VOLUME$/i.test(m[1])) set("colour2", cite(m[1].toUpperCase(), l, m[0]));
      if (m[2]) set("colour2_volume_m3", cite(num(m[2]), l, m[0]));
    }
    if (!/COLOU?R-?\s*[12]\b/i.test(t) && (m = /COLOU?R\s*:?\s*-?\s+(\S+)(?:\s+VOLUME\s*[=:]?\s*(\d+(?:\.\d+)?))?/i.exec(t))) {
      unnumbered++;
      const [name, vol] = unnumbered === 1 ? (["colour1", "colour1_volume_m3"] as const) : unnumbered === 2 ? (["colour2", "colour2_volume_m3"] as const) : [null, null];
      if (name && vol) {
        if (!/^-+$/.test(m[1]) && !/^VOLUME$/i.test(m[1])) set(name, cite(m[1].toUpperCase(), l, m[0]));
        if (m[2]) set(vol, cite(num(m[2]), l, m[0]));
      }
    }
    if ((m = /CEMENT\s+TYPE\s*:?\s*-?\s*(\S.*)$/i.exec(t))) set("cement", cite(m[1].trim(), l, m[0]));
    if ((m = /\bfc\s*=\s*(\d+(?:\.\d+)?)\s*MPa/i.exec(t))) set("fc_mpa", cite(num(m[1]), l, m[0]));
    if ((m = /\bfci\s*=\s*(\d+(?:\.\d+)?)\s*MPa/i.exec(t))) set("fci_mpa", cite(num(m[1]), l, m[0]));
    if ((m = /\bCOVER\s*:?\s*(\d+(?:\.\d+)?)\s*mm/i.exec(t))) set("cover_mm", cite(num(m[1]), l, m[0]));
    if ((m = /REINFORCEMENT\s+BARS\s*:?\s*(\S.*)$/i.exec(t))) set("rebar_spec", cite(m[1].trim(), l, m[0]));
    if ((m = /REINFORCEMENT\s+MESH\s*:?\s*(\S.*)$/i.exec(t))) set("mesh_spec", cite(m[1].trim(), l, m[0]));
  }
}

export function readCatalogue(lines: TextLine[]): CatalogueLine[] {
  const out: CatalogueLine[] = [];
  const at = lines.findIndex((l) => /MATERIAL\s+CATALOGUE|CAST[\s-]*IN\s+MATERIALS?\b/i.test(l.text));
  if (at < 0) return out;
  for (const l of lines.slice(at + 1)) {
    if (/LEGENDS|FINISHES\s*&|^NOTES\b/i.test(l.text)) break;
    if (/^(?:\d{1,2}\s+)?ITEM\s+DESCRIPTION/i.test(l.text) || /\bITEM\b.*\bDESCRIPTION\b/i.test(l.text)) continue;
    const m = MATERIAL_ROW.exec(l.text.trim());
    if (!m) continue;
    const unit = unitOf(m[4]);
    if (!unit) continue;
    out.push({ no: m[1] ?? null, text: m[2].replace(/\s+/g, " ").trim(), qty: num(m[3]), unit, evidence: ev(l) });
  }
  return out;
}

/** Item numbers the catalogue skips (1, 3, 4: where is 2?). A missing number may be an accessory that never reached the text of the sheet. */
export function catalogueGaps(rows: CatalogueLine[]): string[] {
  const nos = rows.map((r) => (r.no ? Number(r.no) : NaN)).filter((n) => Number.isFinite(n));
  if (nos.length < 2) return [];
  const have = new Set(nos);
  const gaps: number[] = [];
  for (let n = Math.min(...nos); n <= Math.max(...nos); n++) if (!have.has(n)) gaps.push(n);
  return gaps.length ? [`The material catalogue skips item ${gaps.join(", ")}: it may be an accessory that is not in the text of the sheet`] : [];
}

export function readRevisions(lines: TextLine[]): RevisionRowRead[] {
  const out: RevisionRowRead[] = [];
  for (const l of lines) {
    const i = l.cells.findIndex((c) => /^\d{1,2}\s+[A-Za-z]{3}\s+\d{4}$/.test(c.text));
    if (i < 1) continue;
    const rev = l.cells[i - 1].text;
    if (!/^[A-Z0-9]{1,3}$/.test(rev)) continue;
    const description = l.cells[i + 1]?.text ?? "";
    const by = l.cells[i + 2]?.text ?? "";
    out.push({ rev, date: l.cells[i].text, description, by, evidence: ev(l, [rev, l.cells[i].text, description, by].join(" ")) });
  }
  return out;
}

const DWG_NO = /^[A-Z0-9]{1,8}(?:-[A-Z0-9]{1,10}){1,4}$/;

function readTitle(allLines: TextLine[]): Title {
  const title: Title = {};
  // "JOB NO.  DWG. NO.  REV." values: a job number like 06-2025, then the drawing number, then the revision.
  for (const l of allLines) {
    const i = l.cells.findIndex((c) => /^\d{2}-\d{4}$/.test(c.text));
    if (i < 0 || !l.cells[i + 1] || !DWG_NO.test(l.cells[i + 1].text) || !/\d/.test(l.cells[i + 1].text)) continue;
    const q = [l.cells[i].text, l.cells[i + 1].text, l.cells[i + 2]?.text ?? ""].join(" ").trim();
    title.job_no ??= cite(l.cells[i].text, l, q);
    title.dwg_no ??= cite(l.cells[i + 1].text, l, q);
    const rev = l.cells[i + 2]?.text;
    if (rev && /^[A-Z0-9]{1,3}$/.test(rev)) title.rev ??= cite(rev, l, q);
    break;
  }
  const after = (label: RegExp, stop: RegExp, maxLines: number): { line: TextLine; text: string } | null => {
    const at = allLines.findIndex((l) => label.test(l.text));
    if (at < 0) return null;
    const lab = allLines[at];
    const labX = lab.cells[0]?.x ?? 0;
    const picked: TextLine[] = [];
    for (const l of allLines.slice(at + 1)) {
      if (l.page !== lab.page || l.rot !== lab.rot || Math.abs(l.across - lab.across) > 40) break;
      const mine = l.cells.filter((c) => c.x >= labX - 4);
      if (mine.length === 0) continue;
      const t = mine.map((c) => c.text).join(" ");
      if (stop.test(t) || /:\s*$/.test(t)) break;
      picked.push({ ...l, cells: mine, text: t });
      if (picked.length >= maxLines) break;
    }
    if (picked.length === 0) return null;
    let text = picked[0].text;
    if (/\b(OF|AND|FOR|AT)$/i.test(text) && picked[1]) text = `${text} ${picked[1].text}`;
    return { line: picked[0], text };
  };
  const client = after(/^CLIENT\s*:?$/i, /CONTRACTOR|CONSULTANT|PROJECT/i, 1);
  if (client) title.client = cite(client.text, client.line);
  const project = after(/^PROJECT\s*:$/i, /CONTRACTOR|CONSULTANT|CLIENT/i, 2);
  if (project) title.project = cite(project.text, project.line);
  const dt = after(/^DRAWING\s+TITLE\s*:?$/i, /SCALE|SHEET/i, 1);
  if (dt) title.drawing_title = cite(dt.text, dt.line);
  return title;
}

// ── The rebar bending schedule ─────────────────────────────────────────────────────────────────────────────────────

type Item = PdfTextItem;
const rotOfItem = (it: Item): 0 | 90 | 180 | 270 => (Math.abs(it.dx) >= Math.abs(it.dy) ? (it.dx >= 0 ? 0 : 180) : it.dy >= 0 ? 90 : 270);
const alongOf = (it: Item, rot: number): number => (rot === 0 ? it.x : rot === 180 ? -it.x : rot === 90 ? it.y : -it.y);
const acrossOf = (it: Item, rot: number): number => (rot === 0 ? -it.y : rot === 180 ? it.y : rot === 90 ? it.x : -it.x);
const centre = (it: Item, rot: number): number => alongOf(it, rot) + (rot === 0 ? 1 : rot === 180 ? -1 : 0) * it.text.length * it.size * 0.25;

type RebarOut = { rows: RebarRow[]; total: Cited<number> | null; rejected: string[] };
function readRebar(items: Item[], page: number): RebarOut | null {
  for (const rot of [270, 90, 0, 180] as const) {
    const mine = items.filter((it) => rotOfItem(it) === rot);
    const head = mine.find((it) => /^MARK$/i.test(it.text));
    if (!head) continue;
    const h = (re: RegExp) => mine.find((it) => re.test(it.text) && Math.abs(acrossOf(it, rot) - acrossOf(head, rot)) <= 4);
    const cols = { mark: head, dia: h(/^DIA\.?$/i), qty: h(/^QTY\.?$/i), length: h(/^LENGTH$/i), unit: h(/^UNIT\s*WT\.?$/i), weight: h(/^WEIGHT$/i), shape: h(/^BENDING\s+SHAPE/i) };
    if (!cols.dia || !cols.qty || !cols.length || !cols.unit || !cols.weight) continue;
    const headAcrossOf = acrossOf(head, rot);
    const pos = [cols.mark, cols.dia, cols.qty, cols.length, cols.unit, cols.weight].map((it) => centre(it, rot));
    const dir = pos[1] >= pos[0] ? 1 : -1;
    const sorted = dir === 1;
    // Column boundaries: halfway between neighbouring headers; everything beyond the weight column (and past the shape header) is the bending shape.
    const edges = pos.slice(1).map((p, i) => (p + pos[i]) / 2);
    const weightEdge = sorted ? (pos[5] + (cols.shape ? centre(cols.shape, rot) : pos[5] + 40)) / 2 : (pos[5] + (cols.shape ? centre(cols.shape, rot) : pos[5] - 40)) / 2;
    const first = pos[0] - dir * 30;
    const shapeLetters = mine.filter((it) => /^[A-D]$/.test(it.text) && Math.abs(acrossOf(it, rot) - headAcrossOf) <= 4 && dir * (alongOf(it, rot) - pos[5]) > 0);
    const shapeEnd = shapeLetters.length ? Math.max(...shapeLetters.map((it) => dir * alongOf(it, rot))) * dir + dir * 25 : pos[5] + dir * 200;
    const totalIt = mine.find((it) => /REBAR\s+TOTAL\s+WEIGHT/i.test(it.text));
    const headAcross = acrossOf(head, rot);
    const endAcross = totalIt ? acrossOf(totalIt, rot) : headAcross + 900;
    const lo = Math.min(headAcross, endAcross), hi = Math.max(headAcross, endAcross);
    const inRows = mine.filter((it) => { const a = acrossOf(it, rot); return a > lo + 3 && a < hi - 3; });
    const colOf = (it: Item): number => {
      const c = centre(it, rot);
      if (dir * (c - first) < 0) return -1;
      let idx = 0;
      for (const e of edges) { if (dir * (c - e) > 0) idx++; else break; }
      if (idx === 5 && dir * (c - weightEdge) > 0) return dir * (c - shapeEnd) > 0 ? -1 : 6;
      return idx;
    };
    // Rows: cells within a row of the schedule share an across coordinate to a few points; the pitch of rows is far larger.
    const cells = inRows.map((it) => ({ it, col: colOf(it), across: acrossOf(it, rot) })).filter((c) => c.col >= 0).sort((a, b) => a.across - b.across);
    const groups: typeof cells[] = [];
    for (const c of cells) {
      const g = groups[groups.length - 1];
      if (g && c.across - g[0].across <= 8) g.push(c); else groups.push([c]);
    }
    const rows: RebarRow[] = [];
    const rejected: string[] = [];
    for (const g of groups) {
      const by = (col: number) => g.filter((c) => c.col === col).map((c) => c.it.text);
      const numeric = (col: number): number | null => { const v = by(col).filter((t) => NUMERIC.test(t)); return v.length === 1 ? num(v[0]) : null; };
      const dia = numeric(1), qty = numeric(2), length = numeric(3), unit = numeric(4), weight = numeric(5);
      if (dia === null || qty === null || length === null || unit === null || weight === null) {
        const filled = [dia, qty, length, unit, weight].filter((v) => v !== null).length;
        if (filled >= 2) rejected.push([...g].sort((a, b) => dir * (alongOf(a.it, rot) - alongOf(b.it, rot))).map((c) => c.it.text).join(" ").slice(0, 200));
        continue;
      }
      const mark = by(0).find((t) => /^[0-9]{0,2}[a-z]?$/i.test(t) && t !== "") ?? null;
      const shape = g.filter((c) => c.col === 6 && NUMERIC.test(c.it.text)).sort((a, b) => dir * (alongOf(a.it, rot) - alongOf(b.it, rot))).map((c) => num(c.it.text));
      const sortedCells = [...g].sort((a, b) => dir * (alongOf(a.it, rot) - alongOf(b.it, rot)));
      const quote = sortedCells.map((c) => c.it.text).join(" ");
      const xs = g.map((c) => c.it.x), ys = g.map((c) => c.it.y);
      rows.push({ mark, dia_mm: dia, qty, length_mm: length, unit_wt_kg: unit, weight_kg: weight, shape, evidence: { page, quote: quote.slice(0, 300), region: [Math.round(Math.min(...xs)), Math.round(Math.min(...ys)), Math.round(Math.max(...xs)), Math.round(Math.max(...ys))], origin: "text" } });
    }
    let total: Cited<number> | null = null;
    if (totalIt) {
      const sameRow = mine.filter((it) => Math.abs(acrossOf(it, rot) - acrossOf(totalIt, rot)) <= 6 && NUMERIC.test(it.text));
      const inline = /REBAR\s+TOTAL\s+WEIGHT\s*:?\s*(\d+(?:\.\d+)?)/i.exec(totalIt.text);
      const v = inline ? num(inline[1]) : sameRow.length ? num(sameRow.sort((a, b) => Math.abs(alongOf(a, rot) - alongOf(totalIt, rot)) - Math.abs(alongOf(b, rot) - alongOf(totalIt, rot)))[0].text) : null;
      if (v !== null) total = { value: v, evidence: { page, quote: `${totalIt.text} ${v}`.slice(0, 300), region: [Math.round(totalIt.x), Math.round(totalIt.y), Math.round(totalIt.x + 120), Math.round(totalIt.y + totalIt.size)], origin: "text" } };
    }
    return { rows, total, rejected };
  }
  return null;
}

const MESH = /(\d{1,2})\s*@\s*(\d{2,3})\s+(A\d{3,4})\s+(WWM|WWF|MESH)/i;
export function readMesh(lines: TextLine[]): MeshNote[] {
  const out: MeshNote[] = [];
  for (const l of lines) {
    for (const c of [l.text, ...l.cells.map((x) => x.text)]) {
      const m = MESH.exec(c);
      if (m && !out.some((o) => o.text === m[0] && o.evidence.quote === l.text)) out.push({ text: m[0].toUpperCase(), dia_mm: num(m[1]), spacing_mm: num(m[2]), ref: m[3].toUpperCase(), evidence: ev(l, m[0]) });
    }
  }
  return out;
}

// ── A page, and the sheet ──────────────────────────────────────────────────────────────────────────────────────────

/** Lines of the specification column of a product sheet: everything at or right of the SPECIFICATION label, horizontal text. */
function specColumn(items: Item[]): TextLine[] {
  const anchor = items.find((it) => rotOfItem(it) === 0 && /^SPECIFICATION\b/i.test(it.text)) ?? items.find((it) => rotOfItem(it) === 0 && /^REQUIRED\s+QTY/i.test(it.text));
  if (!anchor) return [];
  const mine = items.filter((it) => rotOfItem(it) === 0 && it.x >= anchor.x - 6);
  return buildLines(mine, 3.5).sort((a, b) => a.across - b.across);
}

export function readPage(pageNo: number, items: Item[]): PageRead {
  const column = specColumn(items);
  const spec: Spec = {};
  readSpec(column, spec);
  const all = buildLines(items, 3.5);
  const rebar = readRebar(items, pageNo);
  const catalogue = readCatalogue(column);
  return {
    page: pageNo,
    title: readTitle(all),
    revisions: readRevisions(all),
    spec,
    catalogue,
    rebar: rebar && rebar.rows.length > 0 ? { rows: rebar.rows, total: rebar.total } : null,
    mesh: readMesh(all),
    notes: [...(rebar ? rebar.rejected.map((q) => `A schedule row could not be read: ${q}`) : []), ...catalogueGaps(catalogue)],
  };
}

export function readSheet(pages: { n: number; items: Item[] }[]): SheetRead {
  return finishSheet(pages.map((p) => readPage(p.n, p.items)), "pdf");
}

/** The pages as one sheet reading, with the list of what no page gave (shared by the PDF reader and the DXF reader). */
export function finishSheet(reads: PageRead[], file: "pdf" | "dxf"): SheetRead {
  const misses: string[] = [];
  // A rebar sheet also prints the bar and mesh grades; only the headline values make a sheet a product sheet.
  const hasSpec = reads.some((r) => r.spec.required_qty || r.spec.volume_m3 || r.spec.area_m2 || r.spec.fc_mpa);
  const hasRebar = reads.some((r) => r.rebar);
  if (!hasSpec && !hasRebar) misses.push("No specification table and no bending schedule was found in the text of this sheet");
  if (hasSpec) {
    const s = reads.find((r) => r.spec.required_qty || r.spec.volume_m3 || r.spec.area_m2 || r.spec.fc_mpa)!.spec;
    if (!s.required_qty) misses.push("The required quantity was not found");
    if (!s.volume_m3) misses.push("The concrete volume was not found");
    if (!s.fc_mpa) misses.push("The concrete strength was not found");
    if (!reads.some((r) => r.catalogue.length > 0)) misses.push("The material catalogue was not found");
  }
  if (hasRebar) {
    // A DXF table keeps its weights as formulas, so a total is never stored there; the rows are added up instead.
    if (file === "pdf" && !reads.some((r) => r.rebar?.total)) misses.push("The rebar total weight was not found");
  }
  if (!reads.some((r) => r.title.dwg_no)) misses.push("The drawing number in the title block was not found");
  return { pages: reads, misses, reader: "text", ...(file === "dxf" ? { file } : {}) };
}
