import type { BomProposalLine, ProductProposal, SourceRef } from "./proposal";
import type { Evidence } from "./sheetTypes";

// Where a line or a value of a drawing was read, in plain words: the drawing, the page (or the sheet of a DXF) and who read it. Pure. It says
// only what the reading recorded: a line typed by a person is "not read from the drawing", and a line with nothing recorded says exactly that.

export type WhereRead = {
  /** "IPL-1001 Rev C, page 1", "Typed by a person, not read from the drawing", "Page not recorded". */
  text: string;
  /** A reason to look at the page before trusting the line, or null. */
  check: string | null;
};

export const NOT_RECORDED = "Page not recorded";
const BY_PERSON = "Typed by a person, not read from the drawing";

// A DXF whose paper layout has no name of its own is stored as "Sheet Paper space".
const sheetName = (s: string): string => (s === "Sheet Paper space" ? "Paper space" : s);
export const placeOf = (e: Pick<Evidence, "page" | "sheet">): string => (e.sheet ? sheetName(e.sheet) : `page ${e.page}`);

const list = (xs: string[]): string => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "page 1", "pages 1 and 3", "Sheet A and Model space": each place once, in the order it was read. */
export function placesOf(evidence: readonly Pick<Evidence, "page" | "sheet">[]): string {
  const pages = [...new Set(evidence.filter((e) => !e.sheet).map((e) => e.page))].sort((a, b) => a - b);
  const sheets = [...new Set(evidence.map((e) => e.sheet).filter((s): s is string => !!s).map(sheetName))];
  return list([...(pages.length ? [`${pages.length > 1 ? "pages" : "page"} ${list(pages.map(String))}`] : []), ...sheets]);
}

const docName = (r: SourceRef): string => `${r.drawing_no}${r.rev_label ? ` ${/^rev/i.test(r.rev_label) ? r.rev_label : `Rev ${r.rev_label}`}` : ""}`;

/** Which drawing a line was read from. A proposal stored before this was recorded: rebar only ever comes from the rebar drawing, concrete and accessories only from the main sheet, a mesh from either. */
function docOf(p: Pick<ProductProposal, "sources">, line: Pick<BomProposalLine, "kind" | "read_from">): SourceRef | null {
  const from = line.read_from ?? (line.kind === "rebar" ? "rebar" : line.kind === "mesh" && p.sources.rebar ? null : "main");
  return from === "rebar" ? p.sources.rebar : from === "main" ? p.sources.main : null;
}

const aiCheck = (evidence: readonly Evidence[]): string | null =>
  evidence.some((e) => e.origin === "ai" && !e.verified) ? "Read by AI and not matched to the page's own text. Look at the page before you use it." : null;

export function whereRead(p: Pick<ProductProposal, "sources">, line: Pick<BomProposalLine, "kind" | "read_from" | "origin" | "source" | "evidence">): WhereRead {
  const read = line.evidence.filter((e) => e.origin !== "user");
  if (read.length === 0) return { text: line.evidence.length > 0 || line.origin === "user" ? BY_PERSON : NOT_RECORDED, check: null };
  const doc = docOf(p, line);
  const place = placesOf(read);
  // The quantity of a concrete line is the sheet's volume, which a person may have typed over; the strength is still the sheet's.
  if (line.evidence[0].origin === "user") return { text: `Quantity typed by a person, the rest from ${doc ? `${docName(doc)}, ` : ""}${place}`, check: aiCheck(read) };
  return { text: doc ? `${docName(doc)}, ${place}` : place.charAt(0).toUpperCase() + place.slice(1), check: aiCheck(read) };
}

/** The same for one headline value of the main sheet (area, volume, weight). */
export function whereValueRead(p: Pick<ProductProposal, "sources">, e: Evidence): WhereRead {
  return e.origin === "user" ? { text: BY_PERSON, check: null } : { text: `${docName(p.sources.main)}, ${placeOf(e)}`, check: aiCheck([e]) };
}

/** What a person changed on a line after it was read, and where its item code comes from. The sheet never gives the item code. */
export function lineNotes(p: Pick<ProductProposal, "edits">, line: Pick<BomProposalLine, "id" | "sku" | "origin" | "evidence">): string[] {
  const edit = (what: "qty" | "sku") => [...p.edits].reverse().find((e) => e.path === `line.${line.id}.${what}`)?.value ?? null;
  const out: string[] = [];
  if (typeof edit("qty") === "number") out.push("Quantity changed by a person");
  if (line.sku && line.evidence.length > 0) out.push(edit("sku") ? "Item code picked by a person" : "Item code from your item table, not from the drawing");
  return out;
}
