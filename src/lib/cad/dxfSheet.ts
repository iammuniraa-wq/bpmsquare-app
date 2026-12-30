import { buildLines, type PdfTextItem, type TextLine } from "@/lib/drawings/pdfText";
import { positionedTexts, type Tx } from "./dxfPairing";
import { readRebarTable } from "./dxfRebar";
import { readTitleDxf } from "./dxfTitle";
import { catalogueGaps, finishSheet, readCatalogue, readMesh, readRevisions, readSpec } from "./sheetParse";
import type { CatalogueLine, Evidence, MeshNote, PageRead, RevisionRowRead, SheetRead, Spec } from "./sheetTypes";
import type { ExtractItem } from "./types";

// The deterministic reading of a DXF shop drawing into the same SheetRead a PDF sheet gives, so the proposer works from either. A sheet's texts
// become rows exactly as the PDF text layer does and go through the same readers (specification table, material catalogue, revisions, mesh
// notes); the title block is paired by position (dxfPairing, dxfTitle) and the rebar schedule comes from its table entity (dxfRebar). Text inside
// a block definition reaches this reader only where the DXF reader placed it on a sheet (a title block whose labels are a block); a symbol placed
// many times does not. Pure: it works on the rows of the DXF extraction.

/** Drawing units to the reader's "points": a row of the printed sheet is about 3.5 points high and a plotted DXF row about 1.75 mm. */
const SCALE = 2;
const UNIT_TEXT = /^(?:PCS|NOS|NO|EA|SET|SETS|KG|KGS|M|LM|M²|M2|M³|M3)\.?$/i;

const sheetLabel = (layout: string): string => (layout === "Model" ? "Model space" : `Sheet ${layout}`);

/** A unit typed twice on one row (an old text left under a new one) would hide the row from the catalogue reader: the repeat goes. */
function withoutRepeatedUnits(line: TextLine): TextLine {
  const cells = line.cells.filter((c, i) => !(i > 0 && UNIT_TEXT.test(c.text) && line.cells[i - 1].text.toUpperCase() === c.text.toUpperCase()));
  return cells.length === line.cells.length ? line : { ...line, cells, text: cells.map((c) => c.text).join(" ") };
}

const pseudoLine = (t: Tx, page: number): TextLine => ({ page, rot: 0, across: -t.y * SCALE, cells: [{ text: t.text, at: t.x * SCALE, size: t.h * SCALE, x: t.x * SCALE, y: t.y * SCALE }], text: t.text, bbox: [t.x * SCALE, t.y * SCALE, t.x * SCALE, t.y * SCALE] });

const back = (e: Evidence, sheet: string): Evidence => ({ ...e, sheet, ...(e.region ? { region: e.region.map((v) => Math.round(v / SCALE)) as [number, number, number, number] } : {}) });

function backSpec(spec: Spec, sheet: string): Spec {
  const out: Spec = {};
  for (const [k, v] of Object.entries(spec)) if (v) (out as Record<string, unknown>)[k] = { value: v.value, evidence: back(v.evidence, sheet) };
  return out;
}

type TableItem = { cells: string[][]; layout: string; at: [number, number] };

function readLayout(page: number, layout: string, texts: Tx[], tables: TableItem[]): PageRead {
  const sheet = sheetLabel(layout);
  const model = layout === "Model";
  const items: PdfTextItem[] = texts.map((t) => ({ page, text: t.text, x: t.x * SCALE, y: t.y * SCALE, dx: 1, dy: 0, size: t.h * SCALE }));
  let spec: Spec = {};
  let catalogue: CatalogueLine[] = [];
  let revisions: RevisionRowRead[] = [];
  let lines: TextLine[];
  if (model) lines = texts.map((t) => pseudoLine(t, page));
  else {
    lines = buildLines(items, 3.5).map(withoutRepeatedUnits);
    // The specification column starts at its heading: everything right of it (and a little left, where the labels begin) is read.
    const anchor = texts.find((t) => /^SPECIFICATION\b/i.test(t.text)) ?? texts.find((t) => /^REQUIRED\s+QTY/i.test(t.text));
    if (anchor) {
      const column = buildLines(items.filter((it) => it.x >= (anchor.x - 15) * SCALE), 3.5).map(withoutRepeatedUnits).sort((a, b) => a.across - b.across);
      const s: Spec = {};
      readSpec(column, s);
      spec = backSpec(s, sheet);
      catalogue = readCatalogue(column).map((c) => ({ ...c, evidence: back(c.evidence, sheet) }));
    }
    revisions = readRevisions(lines).map((r) => ({ ...r, evidence: back(r.evidence, sheet) }));
  }
  const mesh: MeshNote[] = readMesh(lines).map((m) => ({ ...m, evidence: back(m.evidence, sheet) }));

  const notes: string[] = [];
  let rebar: PageRead["rebar"] = null;
  for (const tb of tables) {
    const t = readRebarTable(tb.cells, (quote) => ({ page, sheet, quote: quote.slice(0, 300), region: [Math.round(tb.at[0]), Math.round(tb.at[1]), Math.round(tb.at[0]), Math.round(tb.at[1])], origin: "text" }));
    if (!t || t.rows.length === 0) continue;
    rebar = { rows: t.rows, total: t.total };
    notes.push(...t.rejected.map((q) => `A schedule row could not be read: ${q}`));
    break;
  }
  return {
    page, title: model ? {} : readTitleDxf(texts, page, sheet), revisions, spec, catalogue, rebar, mesh,
    notes: [...notes, ...catalogueGaps(catalogue)],
  };
}

/** `truncated` is the extraction's count of rows that did not fit a list: text beyond the limit was never seen, and the reading says so. */
export function readDxfSheet(input: { items: readonly ExtractItem[]; truncated?: Record<string, number> }): SheetRead {
  const texts = positionedTexts(input.items);
  const tables: TableItem[] = [];
  for (const it of input.items) {
    if (it.group !== "table" || !Array.isArray(it.value.cells) || !it.source.layout) continue;
    const grid = (it.value.cells as unknown[]).filter(Array.isArray).map((row) => (row as unknown[]).map((c) => String(c ?? "")));
    tables.push({ cells: grid, layout: it.source.layout, at: [it.source.bbox?.[0] ?? 0, it.source.bbox?.[1] ?? 0] });
  }
  // Sheets in the order their text first appears, model space last.
  const layouts: string[] = [];
  for (const l of [...texts.map((t) => t.layout), ...tables.map((t) => t.layout)]) if (!layouts.includes(l)) layouts.push(l);
  const ordered = [...layouts.filter((l) => l !== "Model"), ...layouts.filter((l) => l === "Model")];
  const pages = ordered.map((l, i) => readLayout(i + 1, l, texts.filter((t) => t.layout === l), tables.filter((t) => t.layout === l)));
  const read = finishSheet(pages, "dxf");
  const cut = input.truncated?.text ?? 0;
  return cut > 0 ? { ...read, misses: [...read.misses, `${cut} texts of the file were beyond the row limit and were not read`] } : read;
}

