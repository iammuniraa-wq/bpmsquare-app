// The ONE pre-check every office file passes before exceljs, read-excel-file or mammoth opens it. Those libraries trust the
// file: a merged range, a validation, a defined name, a column span or a <dimension> of a few bytes makes them build
// millions of cells, and a zip can expand a thousandfold. All workspaces share the server process, so one such file
// takes the others down (bpmsquarecore.md section 0).
//
// What is returned is a NEW zip built from bytes inflated here under a cap, with the XML written again from a strict
// reading of it, so the parser can only see what was checked. Honest files are not rejected for stray formatting or
// whole-column rules: those are dropped or cut back to the used area.

import { inflateRawSync } from "node:zlib";

export const OFFICE_LIMITS = {
  maxInputBytes: 25 * 1024 * 1024,
  maxEntries: 5_000,
  maxExpandedBytes: 100 * 1024 * 1024,
  maxXlsxXmlBytes: 60 * 1024 * 1024,
  maxDocxXmlBytes: 24 * 1024 * 1024,
  maxXlsxElements: 4_000_000,
  maxDocxElements: 500_000,
  maxDepth: 512,
  maxSheets: 200,
  /** Cells that hold something. */
  maxFilledCells: 500_000,
  /** Filled cells plus the formatted empty ones kept for writing a file back. */
  maxCells: 700_000,
  /** All the text the cells show, shared strings counted every time they are used. */
  maxTextChars: 30_000_000,
  /** Rows written out for the parser. */
  maxRows: 600_000,
  /** Sum over rows of the furthest column used. */
  maxRowSpan: 20_000_000,
  /** Rows times columns that read-excel-file allocates, all sheets together. */
  maxDenseArea: 4_000_000,
  maxMerges: 20_000,
  maxMergedCells: 200_000,
  maxValidatedCells: 200_000,
  maxDefinedNames: 5_000,
  maxNamedCells: 200_000,
  /** Formatting, merges and rules are kept this far past the last filled cell. */
  rowMargin: 1_000,
  colMargin: 100,
} as const;

const EXCEL_MAX_ROW = 1_048_576;
const EXCEL_MAX_COL = 16_384;

export class OfficeFileError extends Error {
  /** `damaged`: the file is not readable at all, as opposed to one that was refused for its size. */
  constructor(message: string, readonly damaged = false) {
    super(message);
    this.name = "OfficeFileError";
  }
}

/** "values": only what the cells hold is read. "dense": the same, for a reader that builds a full rows x columns table.
 *  "roundtrip": the file is written back to the person, so formatting and rules near the data are kept. */
export type SpreadsheetPurpose = "values" | "dense" | "roundtrip";

type Entry = { name: string; nameBytes: Buffer; utf8: boolean; data: Buffer };

const damaged = () => new OfficeFileError("This file could not be opened. It may be damaged or password protected.", true);
const tooBig = (kind: string, why: string) => new OfficeFileError(`This ${kind} file is too large to open safely (${why}). Remove what is not needed, save it again and upload it.`);

// ── Zip ──────────────────────────────────────────────────────────────────────

function readZip(buf: Buffer, kind: "Excel" | "Word"): Entry[] {
  if (buf.length > OFFICE_LIMITS.maxInputBytes) throw tooBig(kind, `over ${OFFICE_LIMITS.maxInputBytes / 1048576} MB`);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65_536; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw damaged();
  let count = buf.readUInt16LE(eocd + 10);
  let cdSize = buf.readUInt32LE(eocd + 12);
  let cdOffset = buf.readUInt32LE(eocd + 16);
  let cdEnd = eocd;
  const u64 = (at: number) => Number(buf.readBigUInt64LE(at));
  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) {
    const rec = u64(eocd - 20 + 8);
    // The declared place can be shifted by bytes in front of the zip; the record normally sits right before the locator.
    const at = rec + 56 <= buf.length && buf.readUInt32LE(rec) === 0x06064b50 ? rec : eocd - 20 - 56;
    if (at >= 0 && buf.readUInt32LE(at) === 0x06064b50) {
      count = u64(at + 32);
      cdSize = u64(at + 40);
      cdOffset = u64(at + 48);
      cdEnd = at;
    }
  }
  if (count > OFFICE_LIMITS.maxEntries) throw tooBig(kind, "too many parts inside");
  const shift = cdEnd - cdSize - cdOffset;
  if (shift < 0) throw damaged();

  const entries = new Map<string, Entry>();
  let at = cdOffset + shift;
  let expanded = 0;
  let packed = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw damaged();
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    let compSize = buf.readUInt32LE(at + 20);
    const plainSize = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    let local = buf.readUInt32LE(at + 42);
    const nameBytes = buf.subarray(at + 46, at + 46 + nameLen);
    // zip64: the fields that overflowed are listed in this order.
    let x = at + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = buf.readUInt16LE(x);
      const len = buf.readUInt16LE(x + 2);
      if (id === 1) {
        let p = x + 4;
        if (plainSize === 0xffffffff) p += 8;
        if (compSize === 0xffffffff) { compSize = u64(p); p += 8; }
        if (local === 0xffffffff) local = u64(p);
      }
      x += 4 + len;
    }
    at = xEnd + commentLen;

    const name = nameBytes.toString("utf8");
    if (name.endsWith("/")) continue;
    if (flags & 1) throw damaged();
    const head = local + shift;
    if (head + 30 > buf.length || buf.readUInt32LE(head) !== 0x04034b50) throw damaged();
    const from = head + 30 + buf.readUInt16LE(head + 26) + buf.readUInt16LE(head + 28);
    if (from + compSize > buf.length) throw damaged();
    // Parts that share the same packed bytes would be inflated again and again.
    packed += compSize;
    if (packed > buf.length) throw damaged();
    const raw = buf.subarray(from, from + compSize);
    const left = OFFICE_LIMITS.maxExpandedBytes - expanded;
    let data: Buffer;
    if (method === 0) data = raw;
    else if (method === 8) {
      try {
        // The cap is on what actually comes out; the sizes the file declares are not trusted.
        data = inflateRawSync(raw, { maxOutputLength: left + 1 });
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooBig(kind, "it expands to far more than its size");
        throw damaged();
      }
    } else throw damaged();
    expanded += data.length;
    if (expanded > OFFICE_LIMITS.maxExpandedBytes) throw tooBig(kind, "it expands to far more than its size");
    entries.set(name, { name, nameBytes, utf8: (flags & 0x800) !== 0, data });
  }
  return [...entries.values()];
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Stored (not compressed): the content is already capped. */
function writeZip(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const crc = crc32(e.data);
    const flags = e.utf8 ? 0x800 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(e.nameBytes.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(0x21, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(e.data.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(e.nameBytes.length, 28);
    cd.writeUInt32LE(offset, 42);
    parts.push(local, e.nameBytes, e.data);
    central.push(cd, e.nameBytes);
    offset += 30 + e.nameBytes.length + e.data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

// ── XML ──────────────────────────────────────────────────────────────────────

type Attrs = [name: string, value: string][];
type Handlers = {
  open: (name: string, local: string, attrs: Attrs, selfClosing: boolean) => void;
  close: (name: string, local: string) => void;
  text: (raw: string) => void;
  declaration?: (raw: string) => void;
};

const localName = (name: string) => name.slice(name.lastIndexOf(":") + 1);
const NAME = /[^\s/>=<"'&]+/y;
const SPACE = /\s*/y;

/** A strict walk of well-formed XML. Anything a lenient parser might read differently is refused. */
function walkXml(xml: string, h: Handlers, counter: { elements: number; max: number }, kind: "Excel" | "Word"): void {
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = xml.length;
  let depth = 0;
  const bad = () => damaged();
  const match = (re: RegExp, at: number) => { re.lastIndex = at; return re.exec(xml)?.[0] ?? ""; };
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) { h.text(xml.slice(i)); break; }
    if (lt > i) h.text(xml.slice(i, lt));
    const c = xml[lt + 1];
    if (c === "!") {
      if (xml.startsWith("<!--", lt)) {
        const end = xml.indexOf("-->", lt + 4);
        if (end < 0) throw bad();
        i = end + 3;
      } else if (xml.startsWith("<![CDATA[", lt)) {
        const end = xml.indexOf("]]>", lt + 9);
        if (end < 0) throw bad();
        h.text(xml.slice(lt + 9, end).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
        i = end + 3;
      } else throw bad(); // DOCTYPE and entity definitions are never part of an office file.
      continue;
    }
    if (c === "?") {
      const end = xml.indexOf("?>", lt + 2);
      if (end < 0) throw bad();
      if (/^<\?xml\s/.test(xml.slice(lt, lt + 6))) h.declaration?.(xml.slice(lt, end + 2));
      i = end + 2;
      continue;
    }
    if (c === "/") {
      const end = xml.indexOf(">", lt + 2);
      if (end < 0) throw bad();
      const name = xml.slice(lt + 2, end).trimEnd();
      depth--;
      h.close(name, localName(name));
      i = end + 1;
      continue;
    }
    const name = match(NAME, lt + 1);
    if (!name) throw bad();
    if (++counter.elements > counter.max) throw tooBig(kind, "too much content");
    let at = lt + 1 + name.length;
    const attrs: Attrs = [];
    let selfClosing = false;
    for (;;) {
      const space = match(SPACE, at);
      at += space.length;
      const ch = xml[at];
      if (ch === ">") { at++; break; }
      if (ch === "/" && xml[at + 1] === ">") { at += 2; selfClosing = true; break; }
      const attr = match(NAME, at);
      if (!attr || !space) throw bad();
      at += attr.length;
      at += match(SPACE, at).length;
      if (xml[at] !== "=") throw bad();
      at++;
      at += match(SPACE, at).length;
      const quote = xml[at];
      if (quote !== '"' && quote !== "'") throw bad();
      const close = xml.indexOf(quote, at + 1);
      if (close < 0) throw bad();
      const value = xml.slice(at + 1, close);
      if (value.includes("<")) throw bad();
      if (!attrs.some((a) => a[0] === attr)) attrs.push([attr, value]);
      at = close + 1;
      if (attrs.length > 200) throw bad();
    }
    if (!selfClosing && ++depth > OFFICE_LIMITS.maxDepth) throw tooBig(kind, "content nested too deeply");
    h.open(name, localName(name), attrs, selfClosing);
    i = at;
  }
}

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decodeEntities = (s: string) =>
  s.indexOf("&") < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, e: string) => {
    if (e[0] !== "#") return NAMED[e];
    const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });

const escapeAttr = (v: string) => v.replace(/"/g, "&quot;").replace(/>/g, "&gt;");
const escapeText = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const renderTag = (name: string, attrs: Attrs, selfClosing: boolean) => {
  let s = `<${name}`;
  for (const [k, v] of attrs) s += ` ${k}="${escapeAttr(v)}"`;
  return s + (selfClosing ? "/>" : ">");
};

const attrOf = (attrs: Attrs, name: string) => {
  const a = attrs.find((x) => x[0] === name);
  return a ? decodeEntities(a[1]) : null;
};
/** One value for `name`, and no prefixed twin a namespace-dropping reader could take instead. */
const setAttr = (attrs: Attrs, name: string, value: string | null): Attrs => {
  const rest = attrs.filter((a) => a[0].startsWith("xmlns") || localName(a[0]) !== name);
  return value === null ? rest : [[name, value], ...rest];
};

class Out {
  private done: string[] = [];
  private part: string[] = [];
  push(s: string) {
    this.part.push(s);
    if (this.part.length > 20_000) { this.done.push(this.part.join("")); this.part = []; }
  }
  toString() { return this.done.join("") + this.part.join(""); }
}

// ── Addresses ────────────────────────────────────────────────────────────────

type Ref = { col: number; row: number };

function colNumber(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + letters.charCodeAt(i) - 64;
  return n;
}

function colLetters(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function parseRef(s: string): Ref | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(s);
  if (!m) return null;
  const col = colNumber(m[1].toUpperCase());
  const row = Number(m[2]);
  return col >= 1 && col <= EXCEL_MAX_COL && row >= 1 && row <= EXCEL_MAX_ROW ? { col, row } : null;
}

type Area = { top: number; left: number; bottom: number; right: number };

function parseArea(s: string): Area | null {
  const [a, b, extra] = s.split(":");
  if (b === undefined || extra !== undefined) return null;
  const x = parseRef(a);
  const y = parseRef(b);
  if (!x || !y) return null;
  return { top: Math.min(x.row, y.row), left: Math.min(x.col, y.col), bottom: Math.max(x.row, y.row), right: Math.max(x.col, y.col) };
}

type Bounds = { row: number; col: number };

const clip = (a: Area, b: Bounds): Area => ({
  top: a.top, left: a.left,
  bottom: Math.max(a.top, Math.min(a.bottom, b.row + OFFICE_LIMITS.rowMargin)),
  right: Math.max(a.left, Math.min(a.right, b.col + OFFICE_LIMITS.colMargin)),
});
const areaCells = (a: Area) => (a.bottom - a.top + 1) * (a.right - a.left + 1);
const areaText = (a: Area, dollar = "") =>
  `${dollar}${colLetters(a.left)}${dollar}${a.top}:${dollar}${colLetters(a.right)}${dollar}${a.bottom}`;

// ── Spreadsheet ──────────────────────────────────────────────────────────────

type SharedStrings = { length: number[]; blank: boolean[] };

function readSharedStrings(xml: string, into: SharedStrings, counter: { elements: number; max: number }) {
  let index = -1;
  let inItem = false;
  let inText = false;
  let len = 0;
  let blank = true;
  const end = () => {
    into.length[index] = Math.max(into.length[index] ?? 0, len);
    into.blank[index] = (into.blank[index] ?? true) && blank;
    inItem = false;
  };
  walkXml(xml, {
    open: (_n, local, _a, self) => {
      if (local === "si") { index++; len = 0; blank = true; inItem = true; if (self) end(); }
      else if (local === "t" && !self) inText = true;
    },
    close: (_n, local) => {
      if (local === "si" && inItem) end();
      else if (local === "t") inText = false;
    },
    text: (raw) => { if (inItem && inText) { len += raw.length; if (blank && raw.trim()) blank = false; } },
  }, counter, "Excel");
}

/** How many rows and columns of one sheet part hold something, and what each cell costs. */
type Totals = { filled: number; text: number; rowSpan: number; dense: number; rowElements: number };

type CellState = { ref: Ref | null; type: string | null; hasValue: boolean; text: string; textLen: number; formula: boolean };

type SheetScan = { bounds: Bounds; farthest: string; filledAt: Set<number> };

const key = (r: Ref) => r.row * (EXCEL_MAX_COL + 1) + r.col;

/** First pass: which cells hold something. */
function scanSheet(xml: string, purpose: SpreadsheetPurpose, shared: SharedStrings, totals: Totals, counter: { elements: number; max: number }): SheetScan {
  const scan: SheetScan = { bounds: { row: 0, col: 0 }, farthest: "", filledAt: new Set() };
  let row = 0;
  let col = 0;
  let rowRight = 0;
  let cell: CellState | null = null;
  let inValue = false;
  let farArea = 0;

  const finish = () => {
    const c = cell;
    cell = null;
    inValue = false;
    if (!c?.ref) return;
    let len = c.textLen;
    let filled = c.formula || c.hasValue;
    if (c.type === "s" && c.hasValue) {
      const i = Number(c.text);
      len = shared.length[i] ?? 0;
      // A stray space typed far below the table must not size the whole table.
      if (purpose === "dense" && !c.formula && (shared.blank[i] ?? false)) filled = false;
    } else if (purpose === "dense" && !c.formula && c.hasValue && c.textLen === 0) filled = false;
    if (!filled) return;
    scan.filledAt.add(key(c.ref));
    totals.filled++;
    totals.text += len;
    if (totals.filled > OFFICE_LIMITS.maxFilledCells) throw tooBig("Excel", "too many filled cells");
    if (totals.text > OFFICE_LIMITS.maxTextChars) throw tooBig("Excel", "too much text in the cells");
    scan.bounds.row = Math.max(scan.bounds.row, c.ref.row);
    scan.bounds.col = Math.max(scan.bounds.col, c.ref.col);
    rowRight = Math.max(rowRight, c.ref.col);
    if (c.ref.row * c.ref.col > farArea) { farArea = c.ref.row * c.ref.col; scan.farthest = `${colLetters(c.ref.col)}${c.ref.row}`; }
  };
  const endRow = () => {
    totals.rowSpan += rowRight;
    rowRight = 0;
    if (totals.rowSpan > OFFICE_LIMITS.maxRowSpan) throw tooBig("Excel", "values spread very far to the right");
  };

  walkXml(xml, {
    open: (_n, local, attrs, self) => {
      if (local === "row") {
        const r = attrOf(attrs, "r");
        row = r === null ? row + 1 : /^\d{1,7}$/.test(r) ? Number(r) : NaN;
        if (!(row >= 1 && row <= EXCEL_MAX_ROW)) throw damaged();
        totals.rowElements++;
        col = 0;
        if (self) endRow();
      } else if (local === "c") {
        const r = attrOf(attrs, "r");
        const ref = r === null ? (row >= 1 && col < EXCEL_MAX_COL ? { row, col: col + 1 } : null) : parseRef(r);
        if (r !== null && !ref) throw damaged();
        if (ref) col = ref.col;
        cell = { ref, type: attrOf(attrs, "t"), hasValue: false, text: "", textLen: 0, formula: false };
        if (self) finish();
      } else if (cell) {
        if (local === "f") cell.formula = true;
        else if ((local === "v" || local === "t") && !self) { cell.hasValue = true; inValue = true; }
      }
    },
    close: (_n, local) => {
      if (local === "c") finish();
      else if (local === "row") endRow();
      else if (local === "v" || local === "t") inValue = false;
    },
    text: (raw) => {
      if (cell && inValue) {
        cell.textLen += raw.length;
        if (cell.text.length < 12) cell.text += raw.slice(0, 12);
      }
    },
  }, counter, "Excel");
  return scan;
}

type Budget = { merges: number; mergedCells: number; validated: number; names: number; namedCells: number; keptCells: number; rows: number; sheets: number };

const NAME_PART = /^((?:'(?:[^']|'')*'|[^'!,()]+)!)?(\$[A-Z]{1,3}\$\d{1,7})(:\$[A-Z]{1,3}\$\d{1,7})?$/;

/** A defined name's ranges cut back to the used area, or null when it is not a plain list of ranges (exceljs keeps nothing else). */
function boundName(text: string, bounds: Bounds, budget: Budget): string | null {
  const parts = text.match(/(?:'(?:[^']|'')*'|[^,'])+/g);
  if (!parts || parts.join(",") !== text) return null;
  const out: string[] = [];
  let cost = 0;
  for (const part of parts) {
    const m = NAME_PART.exec(part);
    if (!m) return null;
    if (!m[3]) { if (!parseRef(m[2])) return null; out.push(part); cost++; continue; }
    const area = parseArea(`${m[2]}${m[3]}`);
    if (!area) return null;
    const cut = clip(area, bounds);
    cost += areaCells(cut);
    out.push(`${m[1] ?? ""}${areaText(cut, "$")}`);
  }
  if (cost > budget.namedCells) return null;
  budget.namedCells -= cost;
  return out.join(",");
}

/** A validation's ranges cut back to the used area; empty when nothing fits. */
function boundSqref(sqref: string, bounds: Bounds, budget: Budget): string {
  const out: string[] = [];
  for (const token of sqref.split(/\s+/)) {
    if (!token) continue;
    if (!token.includes(":")) {
      if (parseRef(token) && budget.validated >= 1) { budget.validated--; out.push(token); }
      continue;
    }
    const area = parseArea(token);
    if (!area || area.top > bounds.row + OFFICE_LIMITS.rowMargin || area.left > bounds.col + OFFICE_LIMITS.colMargin) continue;
    const cut = clip(area, bounds);
    if (areaCells(cut) > budget.validated) continue;
    budget.validated -= areaCells(cut);
    out.push(areaText(cut));
  }
  return out.join(" ");
}

type RewriteArgs = {
  purpose: SpreadsheetPurpose;
  /** This part's own filled area (null for a part with no sheet data). */
  scan: SheetScan | null;
  /** The filled area of this part, and of the whole workbook for names. */
  bounds: Bounds;
  workbook: Bounds;
  budget: Budget;
  dropEmptyRows: boolean;
  counter: { elements: number; max: number };
  sheetTargets: Set<string>;
};

/** Second pass: write the part again without what would make the parser build more than the file holds. */
function rewrite(xml: string, a: RewriteArgs): string {
  const out = new Out();
  const keepAll = a.purpose === "roundtrip";
  let skip = 0; // depth inside an element being dropped
  let row = 0;
  let col = 0;
  // A row or cell is held back until it is known to be worth keeping.
  let rowOpen: { tag: string; written: boolean } | null = null;
  let definedName: { name: string; attrs: Attrs; text: string } | null = null;
  const sheetIds = new Set<string>();

  const emit = (s: string) => out.push(s);
  const writeRow = () => {
    if (!rowOpen || rowOpen.written) return;
    if (++a.budget.rows > OFFICE_LIMITS.maxRows) throw tooBig("Excel", "too many rows");
    out.push(rowOpen.tag);
    rowOpen.written = true;
  };
  const beyond = (r: number, c: number) => r > a.bounds.row + OFFICE_LIMITS.rowMargin || c > a.bounds.col + OFFICE_LIMITS.colMargin;

  walkXml(xml, {
    declaration: (raw) => out.push(raw),
    open: (name, local, attrs, selfClosing) => {
      if (skip) { if (!selfClosing) skip++; return; }
      const drop = () => { if (!selfClosing) skip = 1; };
      let next = attrs;

      if (local === "dimension") return drop();
      if (a.scan && local === "row") {
        const r = attrOf(attrs, "r");
        row = r === null ? row + 1 : Number(r);
        col = 0;
        const tag = renderTag(name, r === null ? next : setAttr(next, "r", String(row)), false);
        const inReach = row <= a.bounds.row || (keepAll && row <= a.bounds.row + OFFICE_LIMITS.rowMargin);
        rowOpen = { tag, written: false };
        // A row with its place written in the file can be left out without moving the others.
        if (r === null || (inReach && !a.dropEmptyRows)) writeRow();
        if (selfClosing) { if (rowOpen.written) out.push(`</${name}>`); rowOpen = null; }
        return;
      }
      if (a.scan && local === "c") {
        const r = attrOf(attrs, "r");
        const ref = r === null ? (row >= 1 ? { row, col: col + 1 } : null) : parseRef(r);
        if (ref) col = ref.col;
        const filled = !!ref && a.scan.filledAt.has(key(ref));
        if (!filled && (!keepAll || !ref || beyond(ref.row, ref.col))) return drop();
        if (++a.budget.keptCells > OFFICE_LIMITS.maxCells) throw tooBig("Excel", "too many cells");
        // A cell with no address takes its place from its neighbour, so its address is written: the one before may be dropped.
        if (ref) next = setAttr(next, "r", `${colLetters(ref.col)}${ref.row}`);
        writeRow();
        emit(renderTag(name, next, selfClosing));
        return;
      }
      // Anything else inside a row that has not been written goes with it.
      if (rowOpen && !rowOpen.written) return drop();
      if (local === "col" && attrOf(attrs, "min") !== null) {
        if (a.purpose === "dense") return drop();
        const min = Number(attrOf(attrs, "min"));
        let max = Number(attrOf(attrs, "max"));
        if (!(Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max && min <= EXCEL_MAX_COL)) return drop();
        // A column object is built for every column up to `max`: the full width only where the file is written back.
        const near = a.bounds.col + OFFICE_LIMITS.colMargin;
        if (!keepAll && min > near) return drop();
        max = Math.min(max, !keepAll || a.budget.sheets > 20 ? Math.max(min, near) : EXCEL_MAX_COL);
        next = setAttr(setAttr(next, "max", String(max)), "min", String(min));
      } else if (local === "cols" && a.purpose === "dense") {
        return drop();
      } else if (local === "mergeCell") {
        const area = parseArea(attrOf(attrs, "ref") ?? "");
        if (!area || area.top > a.bounds.row + OFFICE_LIMITS.rowMargin || area.left > a.bounds.col + OFFICE_LIMITS.colMargin) return drop();
        const cut = clip(area, a.bounds);
        if (a.budget.merges < 1 || areaCells(cut) > a.budget.mergedCells) return drop();
        a.budget.merges--;
        a.budget.mergedCells -= areaCells(cut);
        next = setAttr(next, "ref", areaText(cut));
      } else if (local === "dataValidation" && attrOf(attrs, "sqref") !== null) {
        if (!keepAll) return drop();
        const sqref = boundSqref(attrOf(attrs, "sqref")!, a.bounds, a.budget);
        if (!sqref) return drop();
        next = setAttr(next, "sqref", sqref);
      } else if (local === "definedName") {
        const named = attrOf(attrs, "name") ?? "";
        // Print areas and titles are read apart and build no cells.
        if (named !== "_xlnm.Print_Area" && named !== "_xlnm.Print_Titles") {
          if (!keepAll || selfClosing || a.budget.names < 1) return drop();
          a.budget.names--;
          definedName = { name, attrs, text: "" };
          return;
        }
        if (!keepAll) return drop();
      } else if (local === "sheet") {
        const id = attrs.find((x) => localName(x[0]) === "id" && x[0] !== "sheetId")?.[1];
        // The same sheet listed again and again is built again and again.
        if (id !== undefined) {
          if (sheetIds.has(id) || sheetIds.size >= OFFICE_LIMITS.maxSheets) throw tooBig("Excel", "too many sheets");
          sheetIds.add(id);
        }
      } else if (local === "Relationship" && (attrOf(attrs, "Type") ?? "").endsWith("/worksheet")) {
        const target = (attrOf(attrs, "Target") ?? "").replace(/^[\s/]*(xl\/)?/, "");
        if (a.sheetTargets.has(target) || a.sheetTargets.size >= OFFICE_LIMITS.maxSheets) throw tooBig("Excel", "too many sheets");
        a.sheetTargets.add(target);
      }
      emit(renderTag(name, next, selfClosing));
    },
    close: (name, local) => {
      if (skip) { skip--; return; }
      if (definedName && local === "definedName") {
        const bounded = boundName(decodeEntities(definedName.text), a.workbook, a.budget);
        if (bounded !== null) out.push(`${renderTag(definedName.name, definedName.attrs, false)}${escapeText(bounded)}</${name}>`);
        definedName = null;
        return;
      }
      if (a.scan && local === "row") {
        if (rowOpen?.written) out.push(`</${name}>`);
        rowOpen = null;
        return;
      }
      emit(`</${name}>`);
    },
    text: (raw) => {
      if (skip) return;
      if (definedName) { definedName.text += raw; return; }
      if (rowOpen && !rowOpen.written) return;
      emit(raw);
    },
  }, a.counter, "Excel");
  return out.toString();
}

// Every part a spreadsheet reader would open: their matching is by name pattern, so anything that looks like XML counts.
const isXmlPart = (name: string) => /\.(xml|rels|vml)/i.test(name);

function xmlText(data: Buffer): string {
  if (data.length >= 2 && ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff) || data[0] === 0 || data[1] === 0)) {
    throw damaged();
  }
  return data.toString("utf8");
}

/** The workbook as it is safe to hand to exceljs or read-excel-file. Throws OfficeFileError with a sentence for the person. */
export function safeXlsx(bytes: Uint8Array, purpose: SpreadsheetPurpose): Buffer {
  const entries = readZip(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), "Excel");
  let xmlBytes = 0;
  for (const e of entries) if (isXmlPart(e.name)) xmlBytes += e.data.length;
  if (xmlBytes > OFFICE_LIMITS.maxXlsxXmlBytes) throw tooBig("Excel", "too much content");

  const parts = entries.filter((e) => isXmlPart(e.name)).map((e) => ({ e, xml: xmlText(e.data) }));
  const counter = () => ({ elements: 0, max: OFFICE_LIMITS.maxXlsxElements });

  const shared: SharedStrings = { length: [], blank: [] };
  const sharedCounter = counter();
  for (const p of parts) if (/<([A-Za-z0-9_]+:)?sst[\s>/]/.test(p.xml)) readSharedStrings(p.xml, shared, sharedCounter);

  const totals: Totals = { filled: 0, text: 0, rowSpan: 0, dense: 0, rowElements: 0 };
  const scans = new Map<string, SheetScan>();
  const workbook: Bounds = { row: 0, col: 0 };
  const scanCounter = counter();
  for (const p of parts) {
    if (!/<([A-Za-z0-9_]+:)?sheetData[\s>/]/.test(p.xml)) continue;
    const scan = scanSheet(p.xml, purpose, shared, totals, scanCounter);
    scans.set(p.e.name, scan);
    if (scans.size > OFFICE_LIMITS.maxSheets) throw tooBig("Excel", "too many sheets");
    workbook.row = Math.max(workbook.row, scan.bounds.row);
    workbook.col = Math.max(workbook.col, scan.bounds.col);
    if (purpose === "dense") {
      totals.dense += scan.bounds.row * scan.bounds.col;
      if (totals.dense > OFFICE_LIMITS.maxDenseArea) {
        throw new OfficeFileError(`This Excel file has a value far outside its table (cell ${scan.farthest}). Delete the rows or columns after the table, save it and upload it again.`);
      }
    }
  }

  const budget: Budget = {
    merges: OFFICE_LIMITS.maxMerges, mergedCells: OFFICE_LIMITS.maxMergedCells, validated: OFFICE_LIMITS.maxValidatedCells,
    names: OFFICE_LIMITS.maxDefinedNames, namedCells: OFFICE_LIMITS.maxNamedCells, keptCells: 0, rows: 0, sheets: scans.size,
  };
  const sheetTargets = new Set<string>();
  const rewriteCounter = counter();
  for (const p of parts) {
    const scan = scans.get(p.e.name) ?? null;
    const xml = rewrite(p.xml, {
      purpose, scan, bounds: scan?.bounds ?? workbook, workbook, budget,
      dropEmptyRows: totals.rowElements > 100_000, counter: rewriteCounter, sheetTargets,
    });
    p.e.data = Buffer.from(xml, "utf8");
  }
  return writeZip(entries);
}

// ── Word ─────────────────────────────────────────────────────────────────────

/** The document as it is safe to hand to mammoth: expanded under a cap, no entity definitions, a bounded amount of XML. */
export function safeDocx(bytes: Uint8Array): Buffer {
  const entries = readZip(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), "Word");
  let xmlBytes = 0;
  for (const e of entries) if (isXmlPart(e.name)) xmlBytes += e.data.length;
  if (xmlBytes > OFFICE_LIMITS.maxDocxXmlBytes) throw tooBig("Word", "too much content");
  const counter = { elements: 0, max: OFFICE_LIMITS.maxDocxElements };
  const nothing: Handlers = { open: () => {}, close: () => {}, text: () => {} };
  for (const e of entries) if (isXmlPart(e.name)) walkXml(xmlText(e.data), nothing, counter, "Word");
  return writeZip(entries);
}
