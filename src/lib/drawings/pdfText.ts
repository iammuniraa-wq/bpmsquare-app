import { inflateSync, constants as zc } from "node:zlib";

// The text layer of a PDF, read without a PDF library (no new package): objects are found by scanning, streams are inflated with node:zlib,
// fonts are decoded through their ToUnicode map, and every shown string becomes one positioned item. Written for the plotted shop drawings
// of a CAD program (one string per text entity, real text, Identity-H fonts), and it says plainly when a file is something else (scanned,
// encrypted, pages inside object streams): the caller then falls back to the model. Pure and bounded; the bytes are a third party's file.

export type PdfTextItem = {
  page: number;
  text: string;
  /** Page space (points), origin of the string. */
  x: number;
  y: number;
  /** Unit vector along the baseline: (1,0) is ordinary horizontal text, (0,-1) is text running down the page. */
  dx: number;
  dy: number;
  size: number;
};

export type PdfTextResult =
  | { ok: true; pages: { n: number; width: number; height: number; items: PdfTextItem[] }[]; chars: number }
  | { ok: false; reason: string };

export const PDF_TEXT_LIMITS = { maxBytes: 20 * 1024 * 1024, maxObjects: 200_000, maxStreamBytes: 40 * 1024 * 1024, maxPages: 30, maxItemsPerPage: 60_000 } as const;

// ── Object syntax ──────────────────────────────────────────────────────────────────────────────────────────────────

type Name = { n: string };
type Ref = { r: number };
type Str = { s: string };
type Dict = Map<string, PObj>;
type PObj = number | boolean | null | Name | Ref | Str | Dict | PObj[];

const isWs = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
const isDelim = (c: number) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;

class Lexer {
  pos = 0;
  constructor(readonly s: string) {}

  skip(): void {
    const s = this.s;
    for (;;) {
      const c = s.charCodeAt(this.pos);
      if (isWs(c)) this.pos++;
      else if (c === 37) { while (this.pos < s.length && s.charCodeAt(this.pos) !== 10 && s.charCodeAt(this.pos) !== 13) this.pos++; }
      else return;
    }
  }

  /** One object, or undefined at the end or at a keyword/closing token (the caller decides). */
  obj(depth = 0): PObj | undefined {
    if (depth > 24) return undefined;
    this.skip();
    const s = this.s;
    const c = s.charCodeAt(this.pos);
    if (Number.isNaN(c)) return undefined;
    if (c === 60 && s.charCodeAt(this.pos + 1) === 60) {
      this.pos += 2;
      const d: Dict = new Map();
      for (;;) {
        this.skip();
        if (s.charCodeAt(this.pos) === 62 && s.charCodeAt(this.pos + 1) === 62) { this.pos += 2; return d; }
        const k = this.obj(depth + 1);
        if (k === undefined || typeof k !== "object" || k === null || !("n" in k)) return d;
        const v = this.obj(depth + 1);
        if (v === undefined) return d;
        d.set((k as Name).n, v);
      }
    }
    if (c === 91) {
      this.pos++;
      const a: PObj[] = [];
      for (;;) {
        this.skip();
        if (s.charCodeAt(this.pos) === 93) { this.pos++; return a; }
        const v = this.obj(depth + 1);
        if (v === undefined) return a;
        a.push(v);
      }
    }
    if (c === 47) {
      this.pos++;
      const st = this.pos;
      while (this.pos < s.length && !isWs(s.charCodeAt(this.pos)) && !isDelim(s.charCodeAt(this.pos))) this.pos++;
      return { n: s.slice(st, this.pos).replace(/#([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))) };
    }
    if (c === 40) return this.literal();
    if (c === 60) {
      const e = s.indexOf(">", this.pos);
      const hex = s.slice(this.pos + 1, e < 0 ? s.length : e).replace(/\s+/g, "");
      this.pos = e < 0 ? s.length : e + 1;
      let out = "";
      for (let i = 0; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2).padEnd(2, "0"), 16) || 0);
      return { s: out };
    }
    if (c === 93 || c === 62 || c === 41 || c === 123 || c === 125) return undefined;
    const st = this.pos;
    while (this.pos < s.length && !isWs(s.charCodeAt(this.pos)) && !isDelim(s.charCodeAt(this.pos))) this.pos++;
    const w = s.slice(st, this.pos);
    if (w === "true") return true;
    if (w === "false") return false;
    if (w === "null") return null;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const n = Number(w);
      if (/^\d+$/.test(w)) {
        const save = this.pos;
        this.skip();
        const g = /^\d+/.exec(s.slice(this.pos, this.pos + 8));
        if (g) {
          this.pos += g[0].length;
          this.skip();
          if (s.charCodeAt(this.pos) === 82 && (isWs(s.charCodeAt(this.pos + 1)) || isDelim(s.charCodeAt(this.pos + 1)) || Number.isNaN(s.charCodeAt(this.pos + 1)))) { this.pos++; return { r: n }; }
        }
        this.pos = save;
      }
      return n;
    }
    this.pos = st;
    return undefined;
  }

  private literal(): Str {
    const s = this.s;
    this.pos++;
    let depth = 1, out = "";
    while (this.pos < s.length && depth > 0) {
      const ch = s[this.pos++];
      if (ch === "\\") {
        const n = s[this.pos++];
        if (n === "n") out += "\n"; else if (n === "r") out += "\r"; else if (n === "t") out += "\t"; else if (n === "b") out += "\b"; else if (n === "f") out += "\f";
        else if (n >= "0" && n <= "7") {
          let o = n;
          while (o.length < 3 && s[this.pos] >= "0" && s[this.pos] <= "7") o += s[this.pos++];
          out += String.fromCharCode(parseInt(o, 8) & 255);
        } else if (n === "\r") { if (s[this.pos] === "\n") this.pos++; }
        else if (n !== "\n") out += n;
      } else if (ch === "(") { depth++; out += ch; }
      else if (ch === ")") { depth--; if (depth > 0) out += ch; }
      else out += ch;
    }
    return { s: out };
  }
}

const isDict = (v: PObj | undefined): v is Dict => v instanceof Map;
const isName = (v: PObj | undefined): v is Name => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Map) && "n" in v;
const isRef = (v: PObj | undefined): v is Ref => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Map) && "r" in v;
const isStr = (v: PObj | undefined): v is Str => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Map) && "s" in v;

type PdfObject = { dict: Dict | null; value: PObj | undefined; stream: string | null };

class Doc {
  private objs = new Map<number, { start: number; end: number }>();
  private parsed = new Map<number, PdfObject>();
  readonly s: string;
  constructor(bytes: Uint8Array) {
    this.s = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
    const re = /(?:^|[\r\n\s])(\d{1,7})\s+(\d{1,5})\s+obj\b/g;
    const marks: { n: number; at: number; body: number }[] = [];
    for (let m = re.exec(this.s); m; m = re.exec(this.s)) {
      marks.push({ n: Number(m[1]), at: m.index, body: m.index + m[0].length });
      if (marks.length > PDF_TEXT_LIMITS.maxObjects) break;
    }
    marks.forEach((m, i) => this.objs.set(m.n, { start: m.body, end: i + 1 < marks.length ? marks[i + 1].at : this.s.length }));
  }
  get count(): number { return this.objs.size; }
  numbers(): number[] { return [...this.objs.keys()]; }

  get(n: number): PdfObject | null {
    const hit = this.parsed.get(n);
    if (hit) return hit;
    const o = this.objs.get(n);
    if (!o) return null;
    const lx = new Lexer(this.s.slice(o.start, Math.min(o.end, o.start + 200_000)));
    const value = lx.obj();
    let stream: string | null = null;
    if (isDict(value)) {
      const rest = this.s.slice(o.start + lx.pos, o.start + lx.pos + 16);
      const k = /^\s*stream\r?\n?/.exec(rest);
      if (k) {
        const from = o.start + lx.pos + k[0].length;
        let to = this.s.indexOf("endstream", from);
        if (to < 0 || to > o.end) to = o.end;
        stream = this.s.slice(from, to).replace(/\r?\n$/, "");
      }
    }
    const out: PdfObject = { dict: isDict(value) ? value : null, value, stream };
    this.parsed.set(n, out);
    return out;
  }

  /** Follow references (a few hops) to the value. */
  resolve(v: PObj | undefined): PObj | undefined {
    for (let i = 0; i < 8 && isRef(v); i++) v = this.get(v.r)?.value;
    return v;
  }
  dict(v: PObj | undefined): Dict | null { const r = this.resolve(v); return isDict(r) ? r : null; }

  /** The decoded bytes (latin1 string) of a stream object, or null when it cannot be decoded here. */
  decoded(n: number): string | null {
    const o = this.get(n);
    if (!o || o.stream === null || !o.dict) return null;
    let filters = this.resolve(o.dict.get("Filter"));
    if (filters === undefined) return o.stream;
    if (!Array.isArray(filters)) filters = [filters];
    let data = Buffer.from(o.stream, "latin1");
    for (const f of filters as PObj[]) {
      const name = isName(this.resolve(f)) ? (this.resolve(f) as Name).n : "";
      if (name !== "FlateDecode" && name !== "Fl") return null;
      try { data = inflateSync(data, { finishFlush: zc.Z_SYNC_FLUSH }); } catch { return null; }
      if (data.byteLength > PDF_TEXT_LIMITS.maxStreamBytes) return null;
    }
    return data.toString("latin1");
  }
}

// ── Fonts ──────────────────────────────────────────────────────────────────────────────────────────────────────────

type FontMap = { bytes: 1 | 2; map: Map<number, string> };

function parseToUnicode(cmap: string): Map<number, string> {
  const out = new Map<number, string>();
  const u16 = (hex: string): string => { let s = ""; for (let i = 0; i + 3 < hex.length + 1; i += 4) s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16)); return s; };
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) out.set(parseInt(m[1], 16), u16(m[2]));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      if (hi < lo || hi - lo > 65535) continue;
      if (m[3].startsWith("[")) {
        let i = lo;
        for (const h of m[3].matchAll(/<([0-9A-Fa-f]+)>/g)) { if (i > hi) break; out.set(i++, u16(h[1])); }
      } else {
        const base = m[3].slice(1, -1);
        const last = parseInt(base.slice(-4), 16);
        for (let c = lo; c <= hi; c++) out.set(c, u16(base.slice(0, -4)) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return out;
}

function loadFonts(doc: Doc, resources: Dict | null, cache: Map<number, FontMap>): Map<string, FontMap> {
  const out = new Map<string, FontMap>();
  const fonts = resources ? doc.dict(resources.get("Font")) : null;
  if (!fonts) return out;
  for (const [name, ref] of fonts) {
    const key = isRef(ref) ? ref.r : -1;
    const cached = key >= 0 ? cache.get(key) : undefined;
    if (cached) { out.set(name, cached); continue; }
    const f = doc.dict(ref);
    if (!f) continue;
    const sub = doc.resolve(f.get("Subtype"));
    const two = isName(sub) && sub.n === "Type0";
    let map = new Map<number, string>();
    const tu = f.get("ToUnicode");
    if (isRef(tu)) { const t = doc.decoded(tu.r); if (t) map = parseToUnicode(t); }
    const fm: FontMap = { bytes: two ? 2 : 1, map };
    if (key >= 0) cache.set(key, fm);
    out.set(name, fm);
  }
  return out;
}

// ── Content streams ────────────────────────────────────────────────────────────────────────────────────────────────

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
const I: M = [1, 0, 0, 1, 0, 0];

function decodeShown(raw: string, font: FontMap | undefined): string {
  if (!font) return raw.replace(/[^\x20-\x7e]/g, "");
  let out = "";
  if (font.bytes === 2) {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const code = (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1);
      const u = font.map.get(code);
      if (u !== undefined) out += u;
    }
  } else {
    for (let i = 0; i < raw.length; i++) { const code = raw.charCodeAt(i); out += font.map.get(code) ?? (code >= 32 ? String.fromCharCode(code) : ""); }
  }
  return out;
}

function readContent(content: string, fonts: Map<string, FontMap>, page: number): PdfTextItem[] {
  const items: PdfTextItem[] = [];
  const lx = new Lexer(content);
  const stack: PObj[] = [];
  const ctmStack: M[] = [];
  let ctm: M = I, tm: M = I, tlm: M = I, leading = 0, size = 0;
  let font: FontMap | undefined;
  let lastKey = "";
  const s = content;

  const num = (v: PObj | undefined): number => (typeof v === "number" ? v : 0);
  const emit = (text: string): void => {
    if (!text) return;
    const key = tm.join(",");
    const last = items[items.length - 1];
    if (last && key === lastKey) { last.text += text; return; }
    lastKey = key;
    const m = mul(tm, ctm);
    const len = Math.hypot(m[0], m[1]) || 1;
    if (items.length >= PDF_TEXT_LIMITS.maxItemsPerPage) return;
    items.push({ page, text, x: m[4], y: m[5], dx: m[0] / len, dy: m[1] / len, size: Math.abs(size) * (Math.hypot(m[2], m[3]) || 1) });
  };

  for (let guard = 0; guard < 5_000_000; guard++) {
    lx.skip();
    if (lx.pos >= s.length) break;
    const c = s.charCodeAt(lx.pos);
    // Inline images: skip to EI.
    const v = lx.obj();
    if (v !== undefined) { stack.push(v); if (stack.length > 64) stack.shift(); continue; }
    if (c === 93 || c === 62 || c === 41 || c === 123 || c === 125) { lx.pos++; continue; }
    const st = lx.pos;
    while (lx.pos < s.length && !isWs(s.charCodeAt(lx.pos)) && !isDelim(s.charCodeAt(lx.pos))) lx.pos++;
    if (lx.pos === st) { lx.pos++; continue; }
    const op = s.slice(st, lx.pos);
    switch (op) {
      case "q": ctmStack.push(ctm); break;
      case "Q": ctm = ctmStack.pop() ?? ctm; break;
      case "cm": if (stack.length >= 6) ctm = mul(stack.slice(-6).map(num) as M, ctm); break;
      case "BT": tm = I; tlm = I; lastKey = ""; break;
      case "Tf": { const nm = stack[stack.length - 2]; font = isName(nm) ? fonts.get(nm.n) : undefined; size = num(stack[stack.length - 1]); break; }
      case "TL": leading = num(stack[stack.length - 1]); break;
      case "Tm": if (stack.length >= 6) { tm = stack.slice(-6).map(num) as M; tlm = tm; } break;
      case "Td": case "TD": {
        const tx = num(stack[stack.length - 2]), ty = num(stack[stack.length - 1]);
        if (op === "TD") leading = -ty;
        tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; break;
      }
      case "T*": tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm; break;
      case "Tj": { const a = stack[stack.length - 1]; if (isStr(a)) emit(decodeShown(a.s, font)); break; }
      case "'": case "\"": {
        tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm;
        const a = stack[stack.length - 1]; if (isStr(a)) emit(decodeShown(a.s, font)); break;
      }
      case "TJ": {
        const a = stack[stack.length - 1];
        if (Array.isArray(a)) {
          let t = "";
          for (const p of a) { if (isStr(p)) t += decodeShown(p.s, font); else if (typeof p === "number" && p < -250 && t && !t.endsWith(" ")) t += " "; }
          emit(t);
        }
        break;
      }
      case "BI": { const e = s.indexOf("EI", lx.pos); lx.pos = e < 0 ? s.length : e + 2; break; }
      default: break;
    }
    stack.length = 0;
  }
  return items;
}

// ── The document ───────────────────────────────────────────────────────────────────────────────────────────────────

export function looksLikePdfBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength > 8 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

export function readPdfText(bytes: Uint8Array): PdfTextResult {
  if (!looksLikePdfBytes(bytes)) return { ok: false, reason: "This is not a PDF" };
  if (bytes.byteLength > PDF_TEXT_LIMITS.maxBytes) return { ok: false, reason: "The PDF is too large to read here" };
  const doc = new Doc(bytes);
  if (/\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(doc.s.slice(-4096)) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(doc.s.slice(0, 4096))) return { ok: false, reason: "The PDF is locked with a password" };

  const pageNums: number[] = [];
  const parentOf = new Map<number, number>();
  const visit = (ref: PObj | undefined, depth: number): void => {
    if (depth > 12 || !isRef(ref)) return;
    const d = doc.get(ref.r)?.dict;
    if (!d) return;
    const type = doc.resolve(d.get("Type"));
    const kids = doc.resolve(d.get("Kids"));
    if (isName(type) && type.n === "Pages" && Array.isArray(kids)) {
      for (const k of kids) { if (isRef(k)) parentOf.set(k.r, ref.r); visit(k, depth + 1); }
    } else if (isName(type) && type.n === "Page") pageNums.push(ref.r);
  };
  let root: number | null = null;
  for (const n of doc.numbers()) {
    const d = doc.get(n)?.dict;
    if (!d) continue;
    const t = d.get("Type");
    if (isName(t) && t.n === "Pages" && !d.has("Parent")) { root = n; break; }
  }
  if (root !== null) visit({ r: root }, 0);
  if (pageNums.length === 0) {
    for (const n of doc.numbers()) { const d = doc.get(n)?.dict; const t = d?.get("Type"); if (isName(t) && t.n === "Page") pageNums.push(n); }
    pageNums.sort((a, b) => a - b);
  }
  if (pageNums.length === 0) return { ok: false, reason: "The PDF stores its pages in a form this reader does not open" };

  const fontCache = new Map<number, FontMap>();
  const pages: { n: number; width: number; height: number; items: PdfTextItem[] }[] = [];
  let chars = 0;
  for (const [i, pn] of pageNums.slice(0, PDF_TEXT_LIMITS.maxPages).entries()) {
    const d = doc.get(pn)?.dict;
    if (!d) continue;
    // Resources and MediaBox may be inherited from a parent Pages node.
    const inherited = (key: string): PObj | undefined => {
      let at: number | undefined = pn;
      for (let h = 0; h < 12 && at !== undefined; h++) { const v = doc.get(at)?.dict?.get(key); if (v !== undefined) return v; at = parentOf.get(at); }
      return undefined;
    };
    const fonts = loadFonts(doc, doc.dict(inherited("Resources")), fontCache);
    const box = doc.resolve(inherited("MediaBox"));
    const nums = Array.isArray(box) ? box.map((x) => (typeof doc.resolve(x) === "number" ? (doc.resolve(x) as number) : 0)) : [0, 0, 0, 0];
    const contents = doc.resolve(d.get("Contents"));
    const refs = Array.isArray(contents) ? contents : contents === undefined ? [] : [d.get("Contents") as PObj];
    let text = "";
    for (const r of refs) if (isRef(r)) { const t = doc.decoded(r.r); if (t) text += `${t}\n`; }
    const items = readContent(text, fonts, i + 1).map((it) => ({ ...it, text: it.text.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim() })).filter((it) => it.text);
    // The same string drawn twice at the same place (overprinting) is one string.
    const seen = new Set<string>();
    const unique = items.filter((it) => { const k = `${it.text}|${Math.round(it.x * 2)}|${Math.round(it.y * 2)}`; if (seen.has(k)) return false; seen.add(k); return true; });
    for (const it of unique) chars += it.text.length;
    pages.push({ n: i + 1, width: Math.abs((nums[2] ?? 0) - (nums[0] ?? 0)), height: Math.abs((nums[3] ?? 0) - (nums[1] ?? 0)), items: unique });
  }
  if (chars < 20) return { ok: false, reason: "The PDF has no text layer (a scan or a picture)" };
  return { ok: true, pages, chars };
}

// ── Lines ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Cell = { text: string; /** along the line */ at: number; size: number; x: number; y: number };
export type TextLine = { page: number; rot: 0 | 90 | 180 | 270; /** perpendicular coordinate (page y for horizontal text) */ across: number; cells: Cell[]; text: string; bbox: [number, number, number, number] };

const rotOf = (dx: number, dy: number): 0 | 90 | 180 | 270 => {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 0 : 180;
  return dy >= 0 ? 90 : 270;
};

/**
 * Items on one baseline become one line, cells in reading order. Items are grouped by the direction the text runs, then by the coordinate
 * across it, within `tol` points: text of a mixed-height row (a unit set a point higher than its value) still joins its row.
 */
export function buildLines(items: readonly PdfTextItem[], tol = 3.5): TextLine[] {
  const lines: TextLine[] = [];
  for (const rot of [0, 90, 180, 270] as const) {
    const mine = items.filter((it) => rotOf(it.dx, it.dy) === rot).map((it) => {
      const along = rot === 0 ? it.x : rot === 180 ? -it.x : rot === 90 ? it.y : -it.y;
      const across = rot === 0 ? -it.y : rot === 180 ? it.y : rot === 90 ? it.x : -it.x;
      return { it, along, across };
    }).sort((a, b) => a.it.page - b.it.page || a.across - b.across || a.along - b.along);
    let cur: typeof mine = [];
    const flush = (): void => {
      if (cur.length === 0) return;
      cur.sort((a, b) => a.along - b.along);
      const cells: Cell[] = cur.map((c) => ({ text: c.it.text, at: c.along, size: c.it.size, x: c.it.x, y: c.it.y }));
      const xs = cur.flatMap((c) => [c.it.x, c.it.x + (rot === 0 ? c.it.text.length * c.it.size * 0.5 : 0)]);
      const ys = cur.map((c) => c.it.y);
      lines.push({ page: cur[0].it.page, rot, across: cur[0].across, cells, text: cells.map((c) => c.text).join(" "), bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys) + (cur[0].it.size || 0)] });
      cur = [];
    };
    let pageOf = -1;
    for (const m of mine) {
      if (cur.length && (m.it.page !== pageOf || m.across - cur[0].across > tol)) flush();
      pageOf = m.it.page;
      cur.push(m);
    }
    flush();
  }
  return lines.sort((a, b) => a.page - b.page || a.rot - b.rot || a.across - b.across);
}
