import { EXTRACT_GROUPS, READER_VERSION, type Confidence, type Coverage, type ExtractGroup, type ExtractItem, type ExtractSource, type HeaderInfo, type ReadOutcome, type TypeCount } from "../types";
import { MAX_BLOCK_TEXT_ROWS, MAX_CLOSED_POLYLINE_ROWS, ROW_LIMITS } from "../limits";
import { sniffCad, unreadableMessage, versionName } from "../sniff";
import { rgbIntToHex } from "../aci";
import { DrawingBuilder } from "./drawing";
import { arcLength, length3d, polyMetrics, type Vertex } from "./geometry";
import { mtextToPlain, oneLine, textToPlain } from "./mtext";
import { Rec, recordStarts, tokenize, type Tokens } from "./tokenizer";
import { titleFieldOf, TITLE_FIELD_LABEL, type TitleField } from "./titleBlock";
import { resolveUnits } from "./units";
import { correctUnits } from "./unitCheck";
import type { UnitsInfo } from "../types";

// Our own DXF reader (design section 2: "DXF read in our own code"). ASCII DXF in, rows and a coverage record out; pure TypeScript, no
// packages, linear in the size of the file. Everything is accounted for: each placed entity is read, counted only, or not read with a reason.

type Status = "read" | "counted" | "notRead";
type Ctx = { layout: string; def: string | null };

/** x' = a·x + c·y + e, y' = b·x + d·y + f: where a point of a block definition lands on the sheet it is placed on. */
type Affine = [number, number, number, number, number, number];
type BlockText = { type: "TEXT" | "MTEXT"; plain: string; raw: string; x: number; y: number; h: number | null; rot: number; layer: string; handle?: string };
type NestedInsert = { name: string; m: Affine };

/** A block placed more often than this on one sheet is a symbol, not a title block or legend: its texts are not repeated on the sheet. */
const MAX_PLACED_TEXT_BLOCK = 2;
/** Blocks inside blocks are followed this deep. */
const MAX_BLOCK_DEPTH = 4;

const mul = (p: Affine, q: Affine): Affine => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

/** The placement of an INSERT: its point, scale and rotation, less the base point of the block it places. */
function placement(at: [number, number], sx: number, sy: number, deg: number, base: [number, number]): Affine {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const m: Affine = [c * sx, s * sx, -s * sy, c * sy, at[0], at[1]];
  return mul(m, [1, 0, 0, 1, -base[0], -base[1]]);
}

const DIM_KINDS = ["linear", "aligned", "angular", "diameter", "radius", "angular (3 point)", "ordinate"] as const;
const LENGTH_DIM = new Set([0, 1, 3, 4, 6]);

// Entities that are recognised and tallied but carry no text or quantity that we extract.
const COUNTED_TYPES = new Set(["POINT", "HATCH", "SPLINE", "ELLIPSE", "SOLID", "TRACE", "3DFACE", "XLINE", "RAY", "WIPEOUT", "IMAGE", "LEADER", "TOLERANCE", "MLINE", "SHAPE", "ATTDEF", "ARC_DIMENSION"]);
const SOLID_TYPES = new Set(["3DSOLID", "BODY", "REGION", "SURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "PLANESURFACE", "NURBSURFACE"]);
const REASON_SOLID = "3D solid or surface: its ACIS data is not read";
const REASON_PROXY = "Proxy entity drawn by an add-on application: its data is not readable without that add-on";
const REASON_UNSUPPORTED = "Entity type not supported by this reader";
const REASON_XREF = "External reference: the file it points to was not supplied";
const REASON_LIMIT = "Row limit for this list reached";

const fmt = (n: number, d = 3): string => String(Number(n.toFixed(d)));
const num = (s: string | undefined): number | undefined => { if (s === undefined) return undefined; const x = Number(s); return Number.isFinite(x) ? x : undefined; };

type Agg = { lines: number; lineLen: number; openPoly: number; openLen: number; closed: number; closedArea: number; closedPerim: number; circles: number; circleArea: number; circleCirc: number; arcs: number; arcLen: number; entities: number };
const newAgg = (): Agg => ({ lines: 0, lineLen: 0, openPoly: 0, openLen: 0, closed: 0, closedArea: 0, closedPerim: 0, circles: 0, circleArea: 0, circleCirc: 0, arcs: 0, arcLen: 0, entities: 0 });

type LayerDef = { name: string; color: number | null; rgb: string | null; off: boolean; frozen: boolean; locked: boolean; linetype: string | null; handle?: string };
type XrefDef = { name: string; path: string; overlay: boolean };

/** `drawingLimit` lowers the drawable-primitive limit (tests only; the product always uses MAX_DRAW_PRIMS). */
export function readDxf(input: Uint8Array | string, opts: { drawingLimit?: number } = {}): ReadOutcome {
  let text: string;
  if (typeof input === "string") text = input;
  else {
    const sniff = sniffCad(input.subarray(0, 4096));
    if (sniff.kind !== "dxf") return { ok: false, status: sniff.kind === "other" ? "unreadable" : "unsupported", message: unreadableMessage(sniff.kind) };
    text = new TextDecoder("utf-8", { fatal: false }).decode(input);
    if (text.includes("�")) text = new TextDecoder("windows-1252").decode(input);
  }
  const t = tokenize(text);
  const starts = recordStarts(t);
  const hasSection = starts.some((s) => t.vals[s].trim().toUpperCase() === "SECTION");
  if (t.n === 0 || !hasSection) {
    return { ok: false, status: "unreadable", message: t.badLine ? `Line ${t.badLine} is not a DXF group code, so this is not a DXF file.` : "This file has no DXF sections, so it is not a DXF file." };
  }
  let first = new Reader(t, starts, opts.drawingLimit, null).run();
  // The unit the file states can be wrong (millimetre drawings saved as inches). The sheets say what it really is; reading again with that unit keeps every quantity in step.
  if (!first.ok) return first;
  const stated = first.header.units;
  const fixed = correctUnits(stated, first.drawing.layouts);
  if (!fixed) return first;
  first = null as never; // the first pass's drawing model is not needed any more
  return new Reader(t, starts, opts.drawingLimit, { stated, used: fixed }).run();
}

class Reader {
  private items: ExtractItem[] = [];
  private groupCount = Object.fromEntries(EXTRACT_GROUPS.map((g) => [g, 0])) as Record<ExtractGroup, number>;
  private truncated: Record<string, number> = {};
  private byType: Record<string, TypeCount> = {};
  private notReadAgg = new Map<string, { type: string; reason: string; count: number; handles: string[]; layers: Set<string>; extra?: string }>();
  private structure: Record<string, number> = {};
  private blockDefs = { blocks: 0, entities: 0, textRead: 0 };
  private layerUse = new Map<string, number>();
  private layers: LayerDef[] = [];
  private geom = new Map<string, { layout: string; layer: string; agg: Agg }>();
  private closedRows = 0;
  private closedOver = 0;
  private blocks = new Map<string, { count: number; attributed: number }>();
  private definedBlocks = new Set<string>();
  private xrefs = new Map<string, XrefDef>();
  private xrefInserts = new Map<string, number>();
  private blockRecordName = new Map<string, string>();
  private layoutByBlock = new Map<string, string>();
  private layoutRows: { name: string; block: string | null; tab: number; paper: [number, number] | null; paperName: string | null; handle?: string }[] = [];
  private viewports: { layout: string; item: ExtractItem }[] = [];
  private textByLayer = new Map<string, { texts: number; lines: number }>();
  private header: HeaderInfo = { version: null, versionName: null, units: resolveUnits(null, null), measurement: null, extents: null, codepage: null };
  private warnings: string[] = [];
  private f = 0.001;
  private dw = new DrawingBuilder();

  private blockTextRows = 0;
  private blockBase = new Map<string, [number, number]>();
  private blockTexts = new Map<string, BlockText[]>();
  private blockNested = new Map<string, NestedInsert[]>();
  private placedInserts: { name: string; layout: string; m: Affine; handle?: string }[] = [];

  constructor(private t: Tokens, private starts: number[], private drawingLimit: number | undefined, private forced: { stated: UnitsInfo; used: UnitsInfo } | null) {}

  // ── Plumbing ──────────────────────────────────────────────────────────────────────────────────────────────────

  private rec(k: number): Rec { return new Rec(this.t, this.starts[k], k + 1 < this.starts.length ? this.starts[k + 1] : this.t.n); }

  private add(group: ExtractGroup, key: string, text: string, value: Record<string, unknown>, source: ExtractSource, confidence: Confidence, reason: string): boolean {
    const limit = ROW_LIMITS[group];
    if (this.groupCount[group] >= limit) { this.truncated[group] = (this.truncated[group] ?? 0) + 1; return false; }
    this.groupCount[group]++;
    this.items.push({ group, key: key.slice(0, 200), text: text.slice(0, 1000), value, source, confidence, reason });
    return true;
  }

  private tally(type: string, status: Status, n = 1): void {
    const c = (this.byType[type] ??= { found: 0, read: 0, counted: 0, notRead: 0 });
    c.found += n;
    c[status] += n;
  }

  private reclass(type: string, from: Status, to: Status, n: number): void {
    const c = this.byType[type];
    if (!c || n <= 0) return;
    c[from] -= n; c[to] += n;
  }

  private notRead(type: string, reason: string, rec: Rec | null, extra?: string, tallied = false): void {
    if (!tallied) this.tally(type, "notRead");
    const k = `${type}|${reason}|${extra ?? ""}`;
    let a = this.notReadAgg.get(k);
    if (!a) { a = { type, reason, count: 0, handles: [], layers: new Set(), extra }; this.notReadAgg.set(k, a); }
    a.count++;
    const h = rec?.handle;
    if (h && a.handles.length < 50) a.handles.push(h);
    if (rec && a.layers.size < 10) a.layers.add(rec.layer);
  }

  private src(rec: Rec, cx: Ctx, bbox?: [number, number, number, number] | null): ExtractSource {
    const s: ExtractSource = { layer: rec.layer };
    if (!cx.def) s.layout = cx.layout;
    const h = rec.handle; if (h) s.handle = h;
    if (cx.def) s.block = cx.def;
    if (bbox) s.bbox = bbox;
    return s;
  }

  private point(rec: Rec, cx = 10, cy = 20): [number, number] | null {
    const x = rec.num(cx), y = rec.num(cy);
    return x === undefined || y === undefined ? null : [x, y];
  }

  private pointBox(p: [number, number] | null): [number, number, number, number] | null { return p ? [p[0], p[1], p[0], p[1]] : null; }

  // ── Main walk ─────────────────────────────────────────────────────────────────────────────────────────────────

  run(): ReadOutcome {
    let section = "";
    let table = "";
    let cur: { name: string; layout: string | null; def: string | null } | null = null;
    const n = this.starts.length;
    for (let k = 0; k < n; k++) {
      const rec = this.rec(k);
      const type = rec.type;
      if (type === "SECTION") {
        section = (rec.get(2) ?? "").trim().toUpperCase();
        if (section === "HEADER") { this.parseHeader(rec); this.f = this.header.units.metresPerUnit; }
        continue;
      }
      if (type === "ENDSEC") { section = ""; continue; }
      if (type === "EOF") break;

      if (section === "TABLES") {
        if (type === "TABLE") { table = (rec.get(2) ?? "").trim().toUpperCase(); continue; }
        if (type === "ENDTAB") { table = ""; continue; }
        if (type === "LAYER") this.layerRecord(rec);
        else if (type === "BLOCK_RECORD") { const h = rec.handle; const nm = (rec.get(2) ?? "").trim(); if (h && nm) this.blockRecordName.set(h.toUpperCase(), nm); this.bump("BLOCK_RECORD"); }
        else if (table) this.bump(table);
        continue;
      }

      if (section === "BLOCKS") {
        if (type === "BLOCK") {
          const name = (rec.get(2) ?? rec.get(3) ?? "").trim();
          const flags = rec.num(70) ?? 0;
          const isModel = /^\*model_space$/i.test(name);
          const isPaper = /^\*paper_space/i.test(name);
          if (flags & 4) this.xrefs.set(name, { name, path: (rec.get(1) ?? "").trim(), overlay: (flags & 8) !== 0 });
          if (!isModel && !isPaper && !name.startsWith("*") && !(flags & 4)) { this.definedBlocks.add(name); this.blockDefs.blocks++; }
          if (!isModel && !isPaper) this.dw.defineBlock(name, [rec.num(10) ?? 0, rec.num(20) ?? 0]);
          if (!isModel && !isPaper) this.blockBase.set(name, [rec.num(10) ?? 0, rec.num(20) ?? 0]);
          cur = { name, layout: isModel ? "Model" : isPaper ? name : null, def: isModel || isPaper ? null : name };
          continue;
        }
        if (type === "ENDBLK") { cur = null; continue; }
        if (!cur) continue;
        if (cur.def && cur.def.startsWith("*")) { // anonymous (dimension, hatch) definitions are graphics only: drawn, never listed
          this.blockDefs.entities++;
          if (rec.type === "SEQEND" || rec.type === "ATTRIB" || rec.type === "VERTEX") continue;
          const own = this.subRecords(k, rec);
          this.dw.add(rec, own.subs, { layout: `block ${cur.def}`, def: cur.def });
          k = own.last;
          continue;
        }
        k = this.entity(k, rec, { layout: cur.layout ?? `block ${cur.def}`, def: cur.def });
        continue;
      }

      if (section === "ENTITIES") {
        const paper = rec.get(67)?.trim() === "1";
        k = this.entity(k, rec, { layout: paper ? (rec.get(410)?.trim() || "Paper space") : "Model", def: null });
        continue;
      }

      if (section === "OBJECTS") {
        if (type === "LAYOUT") this.layoutRecord(rec);
        else this.bump(type);
      }
    }
    return this.finish();
  }

  private bump(name: string): void { this.structure[name] = (this.structure[name] ?? 0) + 1; }

  // ── Header, tables, objects ───────────────────────────────────────────────────────────────────────────────────

  private parseHeader(rec: Rec): void {
    let cur = "";
    const vars: Record<string, [number, string][]> = {};
    for (let i = 1; i < rec.length; i++) {
      const c = rec.code(i), v = rec.val(i);
      if (c === 9) { cur = v.trim(); vars[cur] = []; } else if (cur) vars[cur].push([c, v]);
    }
    const first = (name: string, code: number): string | undefined => vars[name]?.find(([c]) => c === code)?.[1];
    const pick = (a: [number, string][] | undefined, c: number) => num(a?.find(([x]) => x === c)?.[1]);
    const ver = first("$ACADVER", 1)?.trim() ?? null;
    const insunits = num(first("$INSUNITS", 70)) ?? null;
    const measurement = num(first("$MEASUREMENT", 70)) ?? null;
    const mn = vars["$EXTMIN"], mx = vars["$EXTMAX"];
    const x0 = pick(mn, 10), x1 = pick(mx, 10);
    const ext = x0 !== undefined && x1 !== undefined && Math.abs(x0) < 1e19 && Math.abs(x1) < 1e19 ? ([x0, pick(mn, 20) ?? 0, x1, pick(mx, 20) ?? 0] as [number, number, number, number]) : null;
    this.header = { version: ver, versionName: versionName(ver), units: this.forced?.used ?? resolveUnits(insunits, measurement), measurement, extents: ext, codepage: first("$DWGCODEPAGE", 3)?.trim() ?? null };
  }

  private layerRecord(rec: Rec): void {
    const name = (rec.get(2) ?? "").trim();
    if (!name) return;
    const color = rec.num(62);
    const flags = rec.num(70) ?? 0;
    this.layers.push({ name, color: color === undefined ? null : Math.abs(color), rgb: rgbIntToHex(rec.num(420)), off: color !== undefined && color < 0, frozen: (flags & 1) !== 0, locked: (flags & 4) !== 0, linetype: rec.get(6)?.trim() || null, handle: rec.handle });
    this.bump("LAYER");
  }

  private layoutRecord(rec: Rec): void {
    const name = (rec.get(1) ?? "").trim();
    if (!name) return;
    const handles = rec.all(330);
    const block = handles.length > 1 ? this.blockRecordName.get(handles[handles.length - 1].trim().toUpperCase()) ?? null : null;
    const w = rec.num(44), h = rec.num(45);
    this.layoutRows.push({ name, block, tab: rec.num(71) ?? 0, paper: w && h ? [w, h] : null, paperName: rec.get(4)?.trim() || null, handle: rec.handle });
    if (block) this.layoutByBlock.set(block, name);
    this.bump("LAYOUT");
  }

  // ── Entities ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** The ATTRIB records after an INSERT, or the VERTEX records after a POLYLINE, and the index of the last record they use. */
  private subRecords(k: number, rec: Rec): { subs: Rec[]; last: number } {
    const type = rec.type;
    const subs: Rec[] = [];
    let last = k;
    if (type === "INSERT" ? rec.num(66) === 1 : type === "POLYLINE") {
      const want = type === "INSERT" ? "ATTRIB" : "VERTEX";
      let j = k + 1;
      while (j < this.starts.length) {
        const r = this.rec(j);
        if (r.type === want) { subs.push(r); last = j; j++; continue; }
        if (r.type === "SEQEND") last = j;
        break;
      }
    }
    return { subs, last };
  }

  /** Reads the entity at record k and any sub-records it owns (ATTRIB after INSERT, VERTEX after POLYLINE); returns the last record index used. */
  private entity(k: number, rec: Rec, cx: Ctx): number {
    const type = rec.type;
    if (type === "SEQEND" || type === "ATTRIB" || type === "VERTEX") return k; // stray sub-records (a truncated owner) carry nothing alone
    const { subs, last } = this.subRecords(k, rec);
    this.dw.add(rec, subs, cx);

    if (cx.def) { // inside a block definition: only its text is listed; the rest is counted apart
      this.blockDefs.entities++;
      if (type === "TEXT" || type === "MTEXT") { if (this.textEntity(rec, cx, type, true)) this.blockDefs.textRead++; this.keepBlockText(rec, cx.def, type); }
      else if (type === "INSERT") this.keepNestedInsert(rec, cx.def);
      return last;
    }

    this.layerUse.set(rec.layer, (this.layerUse.get(rec.layer) ?? 0) + 1);
    switch (type) {
      case "TEXT": case "MTEXT": this.textEntity(rec, cx, type, false); break;
      case "MLEADER": this.mleader(rec, cx); break;
      case "INSERT": this.insert(rec, cx, subs); break;
      case "DIMENSION": this.dimension(rec, cx); break;
      case "LINE": this.line(rec, cx); break;
      case "LWPOLYLINE": this.lwpolyline(rec, cx); break;
      case "POLYLINE": this.polyline(rec, cx, subs); break;
      case "CIRCLE": this.circle(rec, cx); break;
      case "ARC": this.arc(rec, cx); break;
      case "ACAD_TABLE": this.tableEntity(rec, cx); break;
      case "VIEWPORT": this.viewport(rec, cx); break;
      default:
        if (COUNTED_TYPES.has(type)) this.tally(type, "counted");
        else if (SOLID_TYPES.has(type)) this.notRead(type, REASON_SOLID, rec);
        else if (type === "MESH") this.notRead(type, "Mesh: its faces are not read", rec);
        else if (type === "OLE2FRAME") this.notRead(type, "Embedded OLE object: not read", rec);
        else if (type.includes("PROXY") || type.startsWith("AEC_") || type.startsWith("ACDB")) this.notRead(type, REASON_PROXY, rec);
        else this.notRead(type, REASON_UNSUPPORTED, rec);
    }
    return last;
  }

  private agg(cx: Ctx, rec: Rec): Agg {
    const key = `${cx.layout}\u0000${rec.layer}`;
    let g = this.geom.get(key);
    if (!g) { g = { layout: cx.layout, layer: rec.layer, agg: newAgg() }; this.geom.set(key, g); }
    g.agg.entities++;
    return g.agg;
  }

  private overLimit(type: string, rec: Rec): void { this.notRead(type, REASON_LIMIT, rec); }

  /** Adds the row and tallies the entity as read; a row that did not fit is tallied as not read (row limit). */
  private rowOrLimit(type: string, rec: Rec, ok: boolean): void {
    if (ok) this.tally(type, "read"); else this.overLimit(type, rec);
  }

  private textEntity(rec: Rec, cx: Ctx, type: "TEXT" | "MTEXT", inDef: boolean): boolean {
    let raw: string;
    let plain: string;
    if (type === "MTEXT") {
      raw = rec.all(3).join("") + (rec.get(1) ?? "");
      plain = mtextToPlain(raw);
    } else {
      raw = rec.get(1) ?? "";
      plain = textToPlain(raw);
    }
    if (!inDef) {
      const tl = this.textByLayer.get(rec.layer) ?? { texts: 0, lines: 0 };
      tl.texts++; this.textByLayer.set(rec.layer, tl);
    }
    if (plain === "") { if (!inDef) this.tally(type, "counted"); return false; }
    if (inDef) {
      if (this.blockTextRows >= MAX_BLOCK_TEXT_ROWS) { this.truncated.block_text = (this.truncated.block_text ?? 0) + 1; return false; }
      this.blockTextRows++;
    }
    const p = this.point(rec);
    const value: Record<string, unknown> = { plain, height: rec.num(40) ?? null, rotation_deg: rec.num(50) ?? null };
    if (raw !== plain) value.raw = raw;
    const reason = type === "MTEXT" && raw !== plain ? "Formatting codes removed; the raw text is kept" : "Read as written";
    const ok = this.add("text", type, oneLine(plain), value, this.src(rec, cx, this.pointBox(p)), "high", reason);
    if (!inDef) this.rowOrLimit(type, rec, ok);
    return ok;
  }

  // ── Texts of a block placed on a sheet ────────────────────────────────────────────────────────────────────────
  // A title block is often a block: its labels (SPECIFICATION, VOLUME =, DWG. NO.) live in the definition while the values are typed on the sheet.
  // The definition's texts are listed once as block rows; for a block placed at most MAX_PLACED_TEXT_BLOCK times on a sheet they are also listed
  // where they land on that sheet, so the sheet readers see labels and values side by side.

  private keepBlockText(rec: Rec, def: string, type: "TEXT" | "MTEXT"): void {
    const raw = type === "MTEXT" ? rec.all(3).join("") + (rec.get(1) ?? "") : rec.get(1) ?? "";
    const plain = type === "MTEXT" ? mtextToPlain(raw) : textToPlain(raw);
    const p = this.point(rec);
    if (!plain || !p) return;
    const list = this.blockTexts.get(def) ?? [];
    list.push({ type, plain, raw, x: p[0], y: p[1], h: rec.num(40) ?? null, rot: rec.num(50) ?? 0, layer: rec.layer, ...(rec.handle ? { handle: rec.handle } : {}) });
    this.blockTexts.set(def, list);
  }

  private placementOf(rec: Rec, name: string): Affine | null {
    const at = this.point(rec);
    if (!at) return null;
    const sx = rec.num(41) ?? 1, sy = rec.num(42) ?? sx;
    return placement(at, sx, sy, rec.num(50) ?? 0, this.blockBase.get(name) ?? [0, 0]);
  }

  private keepNestedInsert(rec: Rec, def: string): void {
    const name = (rec.get(2) ?? "").trim();
    if (!name || name.startsWith("*") || name === def) return;
    const m = this.placementOf(rec, name);
    if (!m) return;
    const list = this.blockNested.get(def) ?? [];
    list.push({ name, m });
    this.blockNested.set(def, list);
  }

  private placedBlockTexts(): void {
    const perSheet = new Map<string, number>();
    for (const p of this.placedInserts) perSheet.set(`${p.layout}\u0000${p.name}`, (perSheet.get(`${p.layout}\u0000${p.name}`) ?? 0) + 1);
    for (const p of this.placedInserts) {
      if ((perSheet.get(`${p.layout}\u0000${p.name}`) ?? 0) > MAX_PLACED_TEXT_BLOCK) continue;
      this.emitBlockTexts(p.name, p.m, p.layout, p.handle, p.name, 0);
    }
  }

  private emitBlockTexts(name: string, m: Affine, layout: string, parent: string | undefined, top: string, depth: number): void {
    if (depth > MAX_BLOCK_DEPTH || this.xrefs.has(name)) return;
    const scale = Math.hypot(m[2], m[3]) || 1;
    const turn = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
    for (const t of this.blockTexts.get(name) ?? []) {
      if (this.blockTextRows >= MAX_BLOCK_TEXT_ROWS) { this.truncated.block_text = (this.truncated.block_text ?? 0) + 1; return; }
      this.blockTextRows++;
      const x = m[0] * t.x + m[2] * t.y + m[4], y = m[1] * t.x + m[3] * t.y + m[5];
      const value: Record<string, unknown> = { plain: t.plain, height: t.h === null ? null : t.h * scale, rotation_deg: Math.round((t.rot + turn) * 1e6) / 1e6, placed_from: top };
      if (t.raw !== t.plain) value.raw = t.raw;
      this.add("text", t.type, oneLine(t.plain), value, { layer: t.layer, layout, bbox: [x, y, x, y], ...(t.handle ? { handle: t.handle } : {}), ...(parent ? { parent } : {}) }, "high", `Text of block ${top}, at its place on the sheet`);
    }
    for (const n of this.blockNested.get(name) ?? []) this.emitBlockTexts(n.name, mul(m, n.m), layout, parent, top, depth + 1);
  }

  private mleader(rec: Rec, cx: Ctx): void {
    const raw = rec.get(304) ?? rec.get(1) ?? "";
    const plain = mtextToPlain(raw);
    if (!plain) { this.tally("MLEADER", "counted"); return; }
    const ok = this.add("text", "MLEADER", oneLine(plain), { plain, raw }, this.src(rec, cx), "medium", "Leader note: text found in the leader's content data");
    this.rowOrLimit("MLEADER", rec, ok);
  }

  private insert(rec: Rec, cx: Ctx, subs: Rec[]): void {
    const name = (rec.get(2) ?? "").trim();
    const cols = Math.max(1, rec.num(70) ?? 1), rows = Math.max(1, rec.num(71) ?? 1);
    const count = cols * rows;
    const b = this.blocks.get(name) ?? { count: 0, attributed: 0 };
    b.count += count;
    if (subs.length) b.attributed += count;
    this.blocks.set(name, b);
    if (this.xrefs.has(name)) this.xrefInserts.set(name, (this.xrefInserts.get(name) ?? 0) + count);
    this.tally("INSERT", "read");
    if (!cx.def && count === 1 && name && !name.startsWith("*")) {
      const m = this.placementOf(rec, name);
      if (m) this.placedInserts.push({ name, layout: cx.layout, m, ...(rec.handle ? { handle: rec.handle } : {}) });
    }

    const handle = rec.handle;
    const attrs: { tag: string; text: string; handle?: string; layer: string }[] = [];
    for (const a of subs) {
      const tag = (a.get(2) ?? "").trim();
      const raw = a.get(1) ?? "";
      const plain = textToPlain(raw);
      const invisible = ((a.num(70) ?? 0) & 1) !== 0;
      const ok = tag !== "" && this.add("attribute", tag, plain, { tag, value: plain, ...(raw !== plain ? { raw } : {}), invisible, block: name }, { ...this.src(a, cx, this.pointBox(this.point(a))), block: name, ...(handle ? { parent: handle } : {}) }, "high", invisible ? "Attribute is hidden on the drawing" : "Attribute value as typed");
      this.rowOrLimit("ATTRIB", a, ok);
      attrs.push({ tag, text: plain, handle: a.handle, layer: a.layer });
    }
    if (attrs.length > 0) this.titleBlock(rec, cx, name, attrs);
  }

  private titleBlock(rec: Rec, cx: Ctx, block: string, attrs: { tag: string; text: string; handle?: string; layer: string }[]): void {
    const found = new Map<TitleField, { tag: string; text: string; handle?: string; layer: string }>();
    for (const a of attrs) {
      const field = titleFieldOf(a.tag);
      if (field && !found.has(field)) found.set(field, a);
    }
    const named = /(title|tblk|border|frame|sheet)/i.test(block);
    if (found.size < 3 && !(named && found.size >= 1)) return;
    const strong = found.size >= 3 && named;
    const confidence: Confidence = strong ? "high" : "medium";
    const reason = strong ? "Block named as a title block, fields matched by attribute name" : found.size >= 3 ? "Block name does not say title block; recognised by its attribute names" : "Block named as a title block, but few known fields found";
    for (const [field, a] of found) {
      this.add("title", TITLE_FIELD_LABEL[field], a.text, { field, value: a.text, tag: a.tag, block }, { layer: a.layer, layout: cx.layout, block, ...(a.handle ? { handle: a.handle } : {}), ...(rec.handle ? { parent: rec.handle } : {}) }, a.text ? confidence : "low", a.text ? reason : "The attribute is empty");
    }
  }

  private dimension(rec: Rec, cx: Ctx): void {
    const dtype = (rec.num(70) ?? 0) & 7;
    const kind = DIM_KINDS[dtype] ?? "linear";
    const overrideRaw = rec.get(1);
    const override = overrideRaw !== undefined && overrideRaw.trim() !== "" && overrideRaw.trim() !== "<>" ? textToPlain(overrideRaw) : null;
    let measured = rec.num(42);
    let reason = "Measured value stored in the dimension";
    let confidence: Confidence = "high";
    const p13 = this.point(rec, 13, 23), p14 = this.point(rec, 14, 24);
    if (measured === undefined && p13 && p14 && (dtype === 0 || dtype === 1)) {
      measured = Math.hypot(p14[0] - p13[0], p14[1] - p13[1]);
      reason = "Computed from the two definition points (the file stores no measurement)";
      confidence = "medium";
    }
    const isLength = LENGTH_DIM.has(dtype);
    const shown = override ? (override.includes("<>") ? override.replace("<>", measured !== undefined ? fmt(measured) : "") : override) : measured !== undefined ? fmt(measured) : "";
    if (override) { reason = `Override text typed over the measurement${measured !== undefined ? ` (measured ${fmt(measured)})` : ""}`; if (measured === undefined) confidence = "medium"; }
    if (measured === undefined && !override) { confidence = "low"; reason = "No measurement and no text in the dimension"; }
    const value: Record<string, unknown> = { kind, measured: measured ?? null, override, text: shown, metres: isLength && measured !== undefined ? Number((measured * this.f).toFixed(6)) : null, block: rec.get(2)?.trim() || null };
    if (p13) value.p1 = p13;
    if (p14) value.p2 = p14;
    if (!isLength) value.note = "Angle dimension: not converted to metres";
    const mid = this.point(rec, 11, 21);
    const ok = this.add("dimension", kind, shown || "(empty)", value, this.src(rec, cx, this.pointBox(mid ?? this.point(rec))), confidence, reason);
    this.rowOrLimit("DIMENSION", rec, ok);
  }

  private line(rec: Rec, cx: Ctx): void {
    const a = this.point(rec), b = this.point(rec, 11, 21);
    if (!a || !b) { this.notRead("LINE", "Line without both end points", rec); return; }
    const g = this.agg(cx, rec);
    g.lines++; g.lineLen += Math.hypot(b[0] - a[0], b[1] - a[1]);
    const tl = this.textByLayer.get(rec.layer) ?? { texts: 0, lines: 0 };
    tl.lines++; this.textByLayer.set(rec.layer, tl);
    this.tally("LINE", "read");
  }

  private poly(rec: Rec, cx: Ctx, type: string, vertices: Vertex[], flagClosed: boolean, declared: number | undefined): void {
    let v = vertices;
    let closed = flagClosed;
    let confidence: Confidence = "high";
    let reason = closed ? "Closed polyline: area and perimeter from its vertices" : "Open polyline: length only";
    if (!closed && v.length >= 4 && Math.hypot(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) < 1e-6) {
      closed = true; v = v.slice(0, -1); confidence = "medium"; reason = "Not flagged closed, but its first and last points coincide: treated as closed";
    }
    if (declared !== undefined && declared !== vertices.length) { confidence = "low"; reason = `The polyline declares ${declared} vertices but ${vertices.length} were found`; }
    const m = polyMetrics(v, closed);
    const g = this.agg(cx, rec);
    const f = this.f;
    if (closed && (v.length >= 3 || (v.length === 2 && m.area > 0))) {
      g.closed++; g.closedArea += m.area; g.closedPerim += m.length;
      if (this.closedRows < MAX_CLOSED_POLYLINE_ROWS) {
        this.closedRows++;
        const assumed = this.header.units.assumed;
        this.add("geometry", rec.layer, `area ${fmt(m.area * f * f)} m2, perimeter ${fmt(m.length * f)} m`, { kind: "closed_polyline", area_m2: Number((m.area * f * f).toFixed(6)), perimeter_m: Number((m.length * f).toFixed(6)), vertices: v.length }, this.src(rec, cx, m.bbox), assumed ? "low" : confidence, reason + (assumed ? `; drawing units not stated, ${this.header.units.name}` : ""));
      } else this.closedOver++;
    } else {
      g.openPoly++; g.openLen += m.length;
    }
    this.tally(type, "read");
  }

  private lwpolyline(rec: Rec, cx: Ctx): void {
    const v: Vertex[] = [];
    for (let i = 1; i < rec.length; i++) {
      const c = rec.code(i);
      if (c === 10) v.push({ x: Number(rec.val(i)), y: 0, bulge: 0 });
      else if (c === 20 && v.length) v[v.length - 1].y = Number(rec.val(i));
      else if (c === 42 && v.length) v[v.length - 1].bulge = Number(rec.val(i)) || 0;
    }
    if (v.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) { this.notRead("LWPOLYLINE", "Polyline with unreadable vertex values", rec); return; }
    this.poly(rec, cx, "LWPOLYLINE", v, ((rec.num(70) ?? 0) & 1) === 1, rec.num(90));
  }

  private polyline(rec: Rec, cx: Ctx, subs: Rec[]): void {
    const flags = rec.num(70) ?? 0;
    if (flags & 16) { this.notRead("POLYLINE", "3D mesh polyline: its faces are not read", rec); return; }
    if (flags & 64) { this.notRead("POLYLINE", "Polyface mesh: its faces are not read", rec); return; }
    if (flags & 8) {
      const pts = subs.map((s) => ({ x: s.num(10) ?? NaN, y: s.num(20) ?? NaN, z: s.num(30) ?? 0 })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
      const g = this.agg(cx, rec);
      g.openPoly++; g.openLen += length3d(pts, (flags & 1) !== 0);
      this.tally("POLYLINE", "read");
      return;
    }
    const v: Vertex[] = [];
    for (const s of subs) {
      if (((s.num(70) ?? 0) & 16) !== 0) continue; // spline frame control points are not on the curve
      const x = s.num(10), y = s.num(20);
      if (x !== undefined && y !== undefined) v.push({ x, y, bulge: s.num(42) ?? 0 });
    }
    this.poly(rec, cx, "POLYLINE", v, (flags & 1) === 1, undefined);
  }

  private circle(rec: Rec, cx: Ctx): void {
    const r = rec.num(40);
    if (r === undefined || r <= 0) { this.notRead("CIRCLE", "Circle without a radius", rec); return; }
    const g = this.agg(cx, rec);
    g.circles++; g.circleArea += Math.PI * r * r; g.circleCirc += 2 * Math.PI * r;
    this.tally("CIRCLE", "read");
  }

  private arc(rec: Rec, cx: Ctx): void {
    const r = rec.num(40), a = rec.num(50), b = rec.num(51);
    if (r === undefined || r <= 0 || a === undefined || b === undefined) { this.notRead("ARC", "Arc without radius or angles", rec); return; }
    const g = this.agg(cx, rec);
    g.arcs++; g.arcLen += arcLength(r, a, b);
    this.tally("ARC", "read");
  }

  private tableEntity(rec: Rec, cx: Ctx): void {
    let rows = 0, cols = 0, seenCell = false, open = false;
    const cells: string[] = [];
    // A cell stores its text twice: in groups 303/302 (the value record) and again in group 1. Both are the same words, so one is used, never both.
    let chunks = "", plainText = "";
    const done = () => cells.push(chunks !== "" ? mtextToPlain(chunks) : plainText !== "" ? mtextToPlain(plainText) : "");
    for (let i = 1; i < rec.length; i++) {
      const c = rec.code(i), v = rec.val(i);
      if (c === 171) { if (open) done(); chunks = ""; plainText = ""; open = true; seenCell = true; continue; }
      if (!seenCell) { if (c === 91 && rows === 0) rows = Number(v) || 0; else if (c === 92 && cols === 0) cols = Number(v) || 0; continue; }
      if (c === 303 || c === 302) chunks += v; else if (c === 1) plainText += v;
    }
    if (open) done();
    if (rows <= 0 || cols <= 0 || cells.length === 0) { this.notRead("ACAD_TABLE", "Table without readable rows, columns or cells", rec); return; }
    const grid: string[][] = [];
    for (let r = 0; r < rows; r++) grid.push(cells.slice(r * cols, r * cols + cols));
    const exact = cells.length === rows * cols;
    const head = grid[0]?.filter(Boolean).join(" | ") ?? "";
    const ok = this.add("table", "Table", `${rows} rows, ${cols} columns${head ? `: ${head}` : ""}`, { rows, cols, cells: grid }, this.src(rec, cx, this.pointBox(this.point(rec))), exact ? "medium" : "low", exact ? "Cell text read from the table entity; the cell layout is not yet checked against a real AutoCAD file" : `The table declares ${rows * cols} cells but ${cells.length} were found`);
    this.rowOrLimit("ACAD_TABLE", rec, ok);
  }

  private viewport(rec: Rec, cx: Ctx): void {
    const id = rec.num(69);
    if (id === 1 || id === undefined) { this.tally("VIEWPORT", "counted"); return; }
    const pw = rec.num(40), ph = rec.num(41), vh = rec.num(45);
    const den = ph && vh ? vh / ph : null;
    const value: Record<string, unknown> = { id, width: pw ?? null, height: ph ?? null, view_centre: this.point(rec, 12, 22), view_height: vh ?? null, scale_denominator: den ? Number(den.toFixed(3)) : null };
    const item: ExtractItem = {
      group: "sheet", key: `${cx.layout}: viewport ${id}`, text: den ? `viewport at 1:${fmt(den, 2)}` : "viewport (scale not stated)", value, source: this.src(rec, cx, this.pointBox(this.point(rec))),
      confidence: den ? "high" : "medium", reason: den ? "Scale is the viewed model height over the viewport's paper height" : "The viewport does not state its scale",
    };
    this.viewports.push({ layout: cx.layout, item });
    this.tally("VIEWPORT", "read");
  }

  // ── Wrap up ───────────────────────────────────────────────────────────────────────────────────────────────────

  private finish(): ReadOutcome {
    const t = this.t;
    const f = this.f;
    const units = this.header.units;
    const unitNote = units.assumed ? `; drawing units not stated, ${units.name}` : "";
    const layoutName = (l: string) => this.layoutByBlock.get(l) ?? l;
    this.placedBlockTexts();

    // The inserts of an xref are read, but what they stand for was not supplied.
    for (const [name, x] of this.xrefs) {
      const inserted = this.xrefInserts.get(name) ?? 0;
      this.reclass("INSERT", "read", "notRead", Math.min(inserted, this.byType["INSERT"]?.read ?? 0));
      this.add("xref", name, x.path || "(no path stored)", { name, path: x.path, overlay: x.overlay, inserted, supplied: false }, { block: name }, "high", "Name and path read from the block definition; the referenced file was not supplied");
      this.notReadAgg.set(`INSERT|${REASON_XREF}|${name}`, { type: "INSERT", reason: REASON_XREF, count: inserted, handles: [], layers: new Set<string>(), extra: name });
    }

    const known = new Set<string>();
    for (const l of this.layers) {
      known.add(l.name);
      const state = [l.off ? "off" : "on", l.frozen ? "frozen" : null, l.locked ? "locked" : null].filter(Boolean).join(", ");
      const used = this.layerUse.get(l.name) ?? 0;
      this.add("layer", l.name, `${state}, colour ${l.color ?? "?"}${l.linetype ? `, ${l.linetype}` : ""}, ${used} entities`, { colour: l.color, off: l.off, frozen: l.frozen, locked: l.locked, linetype: l.linetype, entities: used }, { layer: l.name, ...(l.handle ? { handle: l.handle } : {}) }, "high", "From the layer table");
    }
    for (const [name, used] of this.layerUse) {
      if (!known.has(name)) this.add("layer", name, `not in the layer table, ${used} entities`, { entities: used, defined: false }, { layer: name }, "medium", "Used by entities but not defined in the layer table");
    }

    const blockRows = [...this.blocks.entries()].sort((a, b) => b[1].count - a[1].count);
    for (const [name, b] of blockRows) {
      const xr = this.xrefs.has(name);
      const defined = this.definedBlocks.has(name) || xr;
      this.add("block", name, `${b.count} placed${b.attributed ? `, ${b.attributed} with attributes` : ""}${xr ? ", external reference" : ""}`, { count: b.count, attributed: b.attributed, defined: this.definedBlocks.has(name), xref: xr }, { block: name }, defined ? "high" : "medium", defined ? "Counted from the inserts in the drawing" : "Placed but no definition found in the file");
    }

    const vpByLayout = new Map<string, number>();
    for (const v of this.viewports) vpByLayout.set(layoutName(v.layout), (vpByLayout.get(layoutName(v.layout)) ?? 0) + 1);
    for (const l of [...this.layoutRows].sort((a, b) => a.tab - b.tab)) {
      const paper = l.paper ? `${fmt(l.paper[0], 1)} x ${fmt(l.paper[1], 1)} mm` : null;
      const vps = vpByLayout.get(l.name) ?? 0;
      this.add("sheet", l.name, [paper, l.name === "Model" ? "model space" : `${vps} viewport${vps === 1 ? "" : "s"}`].filter(Boolean).join(", "), { tab_order: l.tab, paper_mm: l.paper, paper_name: l.paperName, viewports: vps, is_model: l.name === "Model" }, { layout: l.name, ...(l.handle ? { handle: l.handle } : {}) }, "high", "From the layout object");
    }
    for (const v of this.viewports) {
      const name = layoutName(v.layout);
      this.add(v.item.group, `${name}: viewport ${v.item.value.id}`, v.item.text, v.item.value, { ...v.item.source, layout: name }, v.item.confidence, v.item.reason);
    }

    for (const { layout, layer, agg: a } of this.geom.values()) {
      const parts: string[] = [];
      if (a.lines) parts.push(`${a.lines} lines, ${fmt(a.lineLen * f, 2)} m`);
      if (a.openPoly) parts.push(`${a.openPoly} open polylines, ${fmt(a.openLen * f, 2)} m`);
      if (a.closed) parts.push(`${a.closed} closed polylines, ${fmt(a.closedArea * f * f, 2)} m2`);
      if (a.circles) parts.push(`${a.circles} circles`);
      if (a.arcs) parts.push(`${a.arcs} arcs, ${fmt(a.arcLen * f, 2)} m`);
      if (parts.length === 0) continue;
      this.add("geometry", layer, parts.join("; "), {
        kind: "layer_total", lines: a.lines, line_length_m: Number((a.lineLen * f).toFixed(4)), open_polylines: a.openPoly, open_length_m: Number((a.openLen * f).toFixed(4)),
        closed_polylines: a.closed, closed_area_m2: Number((a.closedArea * f * f).toFixed(4)), closed_perimeter_m: Number((a.closedPerim * f).toFixed(4)), circles: a.circles, circle_area_m2: Number((a.circleArea * f * f).toFixed(4)), arcs: a.arcs, arc_length_m: Number((a.arcLen * f).toFixed(4)),
      }, { layer, layout: layoutName(layout) }, units.assumed ? "low" : "high", `Summed from the shapes on this layer${unitNote}. Plan geometry gives footprint and length, not volume`);
    }
    if (this.closedOver > 0) this.truncated.closed_polylines = this.closedOver;

    // An exploded schedule: text and lines on a layer named like a table. Rebuilding the grid comes with the proposer slice (design section 12, slice 3).
    const hints = new Map<string, string>();
    for (const [layer, c] of this.textByLayer) {
      if (/(sched|table|bom|bbs|list)/i.test(layer) && c.texts >= 8 && c.lines >= 4) hints.set(layer, `Text and lines on layer "${layer}" look like a table that was exploded; the grid is not rebuilt yet (its text is listed under Text)`);
    }

    for (const a of this.notReadAgg.values()) {
      this.add("not_read", a.type + (a.extra ? ` ${a.extra}` : ""), `${a.count} x ${a.reason}`, { type: a.type, reason: a.reason, count: a.count, handles: a.handles, layers: [...a.layers] }, { ...(a.layers.size === 1 ? { layer: [...a.layers][0] } : {}), ...(a.handles[0] ? { handle: a.handles[0] } : {}) }, "high", "Listed so nothing is skipped silently");
    }
    for (const [layer, reason] of hints) {
      this.add("not_read", `Exploded table ${layer}`, reason, { type: "EXPLODED_TABLE", reason, count: 1, layers: [layer] }, { layer }, "medium", "Detected from the layer name and its text and lines");
    }

    for (const it of this.items) { const l = it.source.layout; if (l && this.layoutByBlock.has(l)) it.source.layout = this.layoutByBlock.get(l); }

    const order = new Map<string, number>(EXTRACT_GROUPS.map((g, i) => [g, i]));
    const items = this.items.map((it, i) => [it, i] as const).sort((a, b) => (order.get(a[0].group)! - order.get(b[0].group)!) || a[1] - b[1]).map(([it]) => it);

    let total = 0, read = 0, counted = 0, notRead = 0;
    for (const c of Object.values(this.byType)) { total += c.found; read += c.read; counted += c.counted; notRead += c.notRead; }
    const reasons: Record<string, number> = {};
    for (const a of this.notReadAgg.values()) reasons[a.reason] = (reasons[a.reason] ?? 0) + a.count;
    const groups = Object.fromEntries(EXTRACT_GROUPS.map((g) => [g, 0])) as Record<ExtractGroup, number>;
    for (const it of items) groups[it.group]++;
    const coverage: Coverage = { total, read, counted, notRead, byType: this.byType, notReadReasons: reasons, inBlockDefinitions: this.blockDefs, structure: this.structure, groups, truncated: this.truncated };

    const warnings = [...this.warnings];
    let partial = false;
    if (t.badLine) { partial = true; warnings.push(`Reading stopped at line ${t.badLine}: it is not a DXF group code. Everything before it was read.`); }
    else if (t.truncatedPair || !t.sawEof) { partial = true; warnings.push("The file ends early (no end-of-file marker). Everything before that point was read."); }
    if (this.forced) { const used = this.forced.used.name.replace(" (assumed)", ""); warnings.push(`The file states ${this.forced.stated.name}, but its sheets are drawn at the size of their paper in ${used}. ${used} are used and every quantity in metres is low confidence.`); }
    else if (units.assumed) warnings.push(`The file does not state its drawing units, so ${units.name} are assumed and every quantity in metres is low confidence.`);
    for (const [g, n] of Object.entries(this.truncated)) {
      warnings.push(g === "closed_polylines" ? `${n} closed polylines are not listed one by one (row limit); they are included in the layer totals.` : g === "block_text" ? `${n} texts inside block definitions are not listed (row limit); they are counted with the block definitions.` : `${n} rows of ${g.replace("_", " ")} are not listed (row limit); their entities are counted under Not read.`);
    }
    const drawing = this.dw.build({
      layers: this.layers, units: units.name, readerVersion: READER_VERSION, fileHash: null, layoutName, limit: this.drawingLimit, headerExtents: this.header.extents,
      layouts: this.layoutRows.map((l) => ({ name: l.name, tab: l.tab, paper: l.paper })),
    });
    if (drawing.simplified) warnings.push(`The Drawing view is simplified: it shows the first ${drawing.primitives} shapes and leaves out the rest. The rows under Everything read are complete.`);
    return { ok: true, partial, header: this.header, items, coverage, warnings, drawing };
  }
}
